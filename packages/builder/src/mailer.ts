export * as Mailer from "./mailer"

import net from "node:net"
import tls from "node:tls"

/** One plain-text message. Invite and reset links travel only in `text`. */
export interface Message {
  to: string
  subject: string
  text: string
}

/** The mail port: the server sends only when a configured adapter is present. */
export interface Port {
  send(message: Message): Promise<void>
}

export interface ConsoleOptions {
  log?: (message: string) => void
}

/** Console/dev adapter: records only that a message was sent, never addresses, subject, body or links. */
export function console(options: ConsoleOptions = {}): Port {
  const log = options.log ?? ((message: string) => globalThis.console.info(message))
  return {
    send: async () => {
      log("mail sent")
    },
  }
}

export interface SmtpOptions {
  host: string
  /** Defaults to 465 for direct TLS and 587 otherwise. */
  port?: number
  /** Direct TLS (implicit STARTTLS); otherwise the adapter upgrades with STARTTLS when the server offers it. */
  secure?: boolean
  user?: string
  password?: string
  from: string
  /** Defaults to true. Disable only for local test servers with a self-signed certificate. */
  rejectUnauthorized?: boolean
  timeoutMs?: number
}

/** Minimal SMTP adapter behind the Mailer port: EHLO, STARTTLS, AUTH PLAIN/LOGIN, MAIL/RCPT/DATA and QUIT. */
export function smtp(options: SmtpOptions): Port {
  return { send: (message) => sendSmtp(options, message) }
}

interface Reply {
  code: number
  lines: string[]
}

interface Channel {
  next(): Promise<string>
  detach(): void
}

/** Reads CRLF lines from a socket and supports swapping the socket on a TLS upgrade. */
function channel(socket: net.Socket): Channel {
  let buffer = ""
  const queued: string[] = []
  const waiters: { resolve: (line: string) => void; reject: (cause: Error) => void }[] = []
  let failure: Error | undefined

  const fail = (cause: Error) => {
    failure ??= cause
    while (waiters.length) waiters.shift()!.reject(failure)
  }
  const onData = (chunk: Buffer | string) => {
    buffer += chunk.toString()
    for (let index = buffer.indexOf("\n"); index >= 0; index = buffer.indexOf("\n")) {
      const line = buffer.slice(0, index).replace(/\r$/, "")
      buffer = buffer.slice(index + 1)
      const waiter = waiters.shift()
      if (waiter) waiter.resolve(line)
      else queued.push(line)
    }
  }
  const onError = (cause: Error) => fail(cause)
  const onClose = () => fail(new Error("SMTP connection closed"))
  const onTimeout = () => socket.destroy(new Error("SMTP connection timed out"))
  socket.on("data", onData)
  socket.on("error", onError)
  socket.on("close", onClose)
  socket.on("timeout", onTimeout)

  return {
    next() {
      const line = queued.shift()
      if (line !== undefined) return Promise.resolve(line)
      if (failure !== undefined) return Promise.reject(failure)
      return new Promise((resolve, reject) => waiters.push({ resolve, reject }))
    },
    detach() {
      socket.off("data", onData)
      socket.off("error", onError)
      socket.off("close", onClose)
      socket.off("timeout", onTimeout)
    },
  }
}

async function reply(from: Channel): Promise<Reply> {
  const lines: string[] = []
  for (;;) {
    const line = await from.next()
    if (line.length < 3 || !/^\d{3}/.test(line)) throw new Error("Malformed SMTP response")
    lines.push(line)
    if (line.length === 3 || line[3] === " ") return { code: Number(line.slice(0, 3)), lines }
    if (line[3] !== "-") throw new Error("Malformed SMTP response")
  }
}

/** Sends one line and checks the reply. `label` names the step in errors and never includes the line itself. */
async function command(
  socket: net.Socket,
  from: Channel,
  label: string,
  text: string,
  expected: readonly number[],
): Promise<Reply> {
  socket.write(`${text}\r\n`)
  const response = await reply(from)
  if (!expected.includes(response.code)) throw new Error(`SMTP ${label} failed: ${response.lines.join(" ")}`)
  return response
}

function openSocket(options: SmtpOptions, port: number): Promise<net.Socket> {
  if (options.secure)
    return new Promise((resolve, reject) => {
      const socket = tls.connect(
        {
          host: options.host,
          port,
          servername: options.host,
          rejectUnauthorized: options.rejectUnauthorized ?? true,
        },
        () => resolve(socket),
      )
      socket.once("error", reject)
    })
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: options.host, port }, () => resolve(socket))
    socket.once("error", reject)
  })
}

function upgrade(socket: net.Socket, options: SmtpOptions): Promise<net.Socket> {
  socket.pause()
  return new Promise((resolve, reject) => {
    const secured = tls.connect(
      {
        socket,
        servername: options.host,
        rejectUnauthorized: options.rejectUnauthorized ?? true,
      },
      () => resolve(secured),
    )
    secured.once("error", reject)
  })
}

function cleanHeader(value: string) {
  return value.replace(/[\r\n]+/g, " ").trim()
}

function address(value: string) {
  const angle = /<([^>]+)>/.exec(value.trim())
  return (angle?.[1] ?? value).replace(/[\r\n<>]/g, "").trim()
}

function mailbox(value: string) {
  return `<${address(value)}>`
}

function messageData(from: string, message: Message) {
  const headers = [
    `From: ${cleanHeader(from)}`,
    `To: ${cleanHeader(message.to)}`,
    `Subject: ${cleanHeader(message.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
  ].join("\r\n")
  const body = message.text
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => (line.startsWith(".") ? `.${line}` : line))
    .join("\r\n")
  return `${headers}\r\n\r\n${body}`
}

function authenticate(socket: net.Socket, from: Channel, options: SmtpOptions, capabilities: readonly string[]) {
  if (options.user === undefined) return Promise.resolve()
  const authLine = capabilities.find((line) => /^AUTH\b/i.test(line))
  if (!authLine) return Promise.reject(new Error("SMTP server does not offer AUTH"))
  if (/LOGIN/i.test(authLine) && !/PLAIN/i.test(authLine)) return authLogin(socket, from, options)
  return authPlain(socket, from, options)
}

async function authPlain(socket: net.Socket, from: Channel, options: SmtpOptions) {
  const token = Buffer.from(`\0${options.user}\0${options.password ?? ""}`).toString("base64")
  socket.write(`AUTH PLAIN ${token}\r\n`)
  const first = await reply(from)
  if (first.code === 334) await command(socket, from, "AUTH", token, [235])
  else if (first.code !== 235) throw new Error(`SMTP AUTH failed: ${first.lines.join(" ")}`)
}

async function authLogin(socket: net.Socket, from: Channel, options: SmtpOptions) {
  await command(socket, from, "AUTH LOGIN", "AUTH LOGIN", [334])
  await command(socket, from, "AUTH", Buffer.from(options.user ?? "").toString("base64"), [334])
  await command(socket, from, "AUTH", Buffer.from(options.password ?? "").toString("base64"), [235])
}

async function sendSmtp(options: SmtpOptions, message: Message) {
  const port = options.port ?? (options.secure ? 465 : 587)
  const timeoutMs = options.timeoutMs ?? 15_000
  let socket = await openSocket(options, port)
  socket.setTimeout(timeoutMs)
  let from = channel(socket)
  try {
    await reply(from).then((greeting) => {
      if (greeting.code !== 220) throw new Error(`SMTP greeting failed: ${greeting.lines.join(" ")}`)
    })
    let ehlo = await command(socket, from, "EHLO", "EHLO localhost", [250])
    if (!options.secure && ehlo.lines.some((line) => /^250[ -]STARTTLS\b/i.test(line))) {
      await command(socket, from, "STARTTLS", "STARTTLS", [220])
      from.detach()
      socket = await upgrade(socket, options)
      socket.setTimeout(timeoutMs)
      from = channel(socket)
      ehlo = await command(socket, from, "EHLO", "EHLO localhost", [250])
    }
    const capabilities = ehlo.lines.map((line) => line.slice(4))
    await authenticate(socket, from, options, capabilities)
    await command(socket, from, "MAIL FROM", `MAIL FROM:${mailbox(options.from)}`, [250])
    await command(socket, from, "RCPT TO", `RCPT TO:${mailbox(message.to)}`, [250, 251])
    await command(socket, from, "DATA", "DATA", [354])
    const content = messageData(options.from, message)
    socket.write(content.endsWith("\r\n") ? `${content}.\r\n` : `${content}\r\n.\r\n`)
    const accepted = await reply(from)
    if (accepted.code !== 250) throw new Error(`SMTP message refused: ${accepted.lines.join(" ")}`)
    socket.write("QUIT\r\n")
    await reply(from)
      .then(() => undefined)
      .catch(() => undefined)
  } finally {
    from.detach()
    socket.destroy()
  }
}
