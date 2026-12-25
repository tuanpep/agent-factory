import { expect, test } from "bun:test"
import net from "node:net"

import { Mailer } from "@xone/builder/mailer"

function fakeSmtp(
  options: {
    refuseRcpt?: string
    auth?: "plain" | "plain-challenge" | "login"
    rejectAuth?: boolean
  } = {},
) {
  return new Promise<{ port: number; commands: string[]; data: () => string; close: () => Promise<void> }>(
    (resolve) => {
      const commands: string[] = []
      let dataLines: string[] = []
      let captured = ""
      let inData = false
      const authMode = options.auth ?? "plain"
      const server = net.createServer((socket) => {
        let buffer = ""
        let authStage: "none" | "login-user" | "login-pass" | "plain-token" = "none"
        const authReply = () => (options.rejectAuth ? "535 5.7.8 authentication failed\r\n" : "235 ok\r\n")
        socket.write("220 test ESMTP\r\n")
        const handle = (line: string) => {
          if (inData) {
            if (line === ".") {
              inData = false
              captured = dataLines.join("\r\n")
              dataLines = []
              socket.write("250 queued\r\n")
            } else {
              dataLines.push(line)
            }
            return
          }
          if (authStage === "login-user") {
            authStage = "login-pass"
            socket.write("334 UGFzc3dvcmQ6\r\n")
            return
          }
          if (authStage === "login-pass" || authStage === "plain-token") {
            authStage = "none"
            socket.write(authReply())
            return
          }
          commands.push(line)
          if (line.startsWith("EHLO")) {
            const capability = authMode === "login" ? "AUTH LOGIN" : "AUTH PLAIN"
            socket.write(`250-test\r\n250 ${capability}\r\n`)
          } else if (line === "AUTH LOGIN") {
            authStage = "login-user"
            socket.write("334 VXNlcm5hbWU6\r\n")
          } else if (line.startsWith("AUTH PLAIN")) {
            if (authMode === "plain-challenge") {
              authStage = "plain-token"
              socket.write("334 \r\n")
            } else {
              socket.write(authReply())
            }
          } else if (line.startsWith("MAIL FROM")) socket.write("250 ok\r\n")
          else if (line.startsWith("RCPT TO")) {
            if (options.refuseRcpt && line.includes(options.refuseRcpt)) socket.write("550 no such user\r\n")
            else socket.write("250 ok\r\n")
          } else if (line === "DATA") {
            inData = true
            socket.write("354 go\r\n")
          } else if (line === "QUIT") {
            socket.write("221 bye\r\n")
            socket.end()
          }
        }
        socket.on("data", (chunk) => {
          buffer += chunk.toString()
          for (let index = buffer.indexOf("\r\n"); index >= 0; index = buffer.indexOf("\r\n")) {
            const line = buffer.slice(0, index)
            buffer = buffer.slice(index + 2)
            handle(line)
          }
        })
      })
      server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        if (!address || typeof address === "string") throw new Error("No TCP address")
        resolve({
          port: address.port,
          commands,
          data: () => captured,
          close: () => new Promise<void>((done) => server.close(() => done())),
        })
      })
    },
  )
}

test("console mailer logs only that a mail was sent and never the link", async () => {
  const lines: string[] = []
  const mailer = Mailer.console({ log: (line) => lines.push(line) })
  await mailer.send({
    to: "person@example.test",
    subject: "Reset your Yellow Duck password",
    text: "Reset your password: http://example.test/reset-password?token=raw-secret-token",
  })
  expect(lines).toEqual(["mail sent"])
  expect(lines.join("\n")).not.toContain("raw-secret-token")
  expect(lines.join("\n")).not.toContain("person@example.test")
})

test("smtp mailer delivers headers and dot-stuffed body through EHLO, AUTH, MAIL, RCPT and DATA", async () => {
  const server = await fakeSmtp()
  try {
    const mailer = Mailer.smtp({
      host: "127.0.0.1",
      port: server.port,
      user: "smtp-user",
      password: "smtp-secret",
      from: "Yellow Duck <no-reply@example.test>",
    })
    await mailer.send({
      to: "person@example.test",
      subject: "Reset",
      text: ".leading dot\r\nReset: http://example.test/reset-password?token=raw-token",
    })
    expect(server.commands.some((line) => line.startsWith("AUTH PLAIN "))).toBe(true)
    expect(server.commands).toContain("MAIL FROM:<no-reply@example.test>")
    expect(server.commands).toContain("RCPT TO:<person@example.test>")
    const data = server.data()
    expect(data).toContain("To: person@example.test")
    expect(data).toContain("Subject: Reset")
    expect(data).toContain("..leading dot")
    expect(data).toContain("http://example.test/reset-password?token=raw-token")
  } finally {
    await server.close()
  }
})

test("smtp mailer rejects when the server refuses the recipient", async () => {
  const server = await fakeSmtp({ refuseRcpt: "blocked@example.test" })
  try {
    const mailer = Mailer.smtp({
      host: "127.0.0.1",
      port: server.port,
      from: "no-reply@example.test",
    })
    await expect(mailer.send({ to: "blocked@example.test", subject: "Hello", text: "body" })).rejects.toThrow("RCPT")
  } finally {
    await server.close()
  }
})

test("smtp auth failures never include credentials in the error", async () => {
  const user = "smtp-user"
  const password = "super-secret-smtp-password"
  for (const auth of ["login", "plain-challenge", "plain"] as const) {
    const server = await fakeSmtp({ auth, rejectAuth: true })
    try {
      const mailer = Mailer.smtp({
        host: "127.0.0.1",
        port: server.port,
        user,
        password,
        from: "no-reply@example.test",
      })
      const rejected = await mailer.send({ to: "person@example.test", subject: "Hello", text: "body" }).then(
        () => undefined,
        (cause: unknown) => cause,
      )
      expect(rejected).toBeInstanceOf(Error)
      const message = (rejected as Error).message
      expect(message).toContain("AUTH")
      expect(message).toContain("535")
      expect(message).not.toContain(password)
      expect(message).not.toContain(user)
      expect(message).not.toContain(Buffer.from(password).toString("base64"))
      expect(message).not.toContain(Buffer.from(user).toString("base64"))
      expect(message).not.toContain(Buffer.from(`\0${user}\0${password}`).toString("base64"))
    } finally {
      await server.close()
    }
  }
})
