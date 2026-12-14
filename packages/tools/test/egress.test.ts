import { describe, expect, test } from "bun:test"

import { Egress } from "../src/egress"

const check = (url: string, allowHosts?: string[]) => Egress.check(new URL(url), allowHosts)

describe("Egress.blocked", () => {
  test.each([
    "0.0.0.0",
    "0.1.2.3",
    "10.0.0.1",
    "100.64.0.1",
    "100.127.255.255",
    "127.0.0.1",
    "127.255.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "192.0.0.5",
    "198.18.0.1",
    "198.19.255.255",
    "224.0.0.1",
    "240.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "febf::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "::ffff:169.254.169.254",
    "[::1]",
    "0:0:0:0:0:0:0:1",
  ])("blocks %s", (address) => expect(Egress.blocked(address)).toBe(true))

  test.each([
    "8.8.8.8",
    "1.1.1.1",
    "100.63.255.255",
    "100.128.0.1",
    "172.15.0.1",
    "172.32.0.1",
    "169.253.0.1",
    "192.0.2.1",
    "198.17.0.1",
    "198.20.0.1",
    "223.255.255.255",
    "2606:4700:4700::1111",
    "2001:db8::1",
    "::ffff:8.8.8.8",
    "fec0::1",
  ])("allows %s", (address) => expect(Egress.blocked(address)).toBe(false))
})

describe("Egress.check", () => {
  test("refuses IP literals, including bracketed and mapped IPv6", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://[::1]:8080/",
      "http://[::ffff:127.0.0.1]/",
      "http://169.254.169.254/latest/meta-data",
      "http://2130706433/",
      "http://[fe80::1]/",
    ])
      expect(check(url)).rejects.toThrow("refused")
  })

  test("refuses localhost and subdomains of it", async () => {
    expect(check("http://localhost:3000/")).rejects.toThrow("local machine")
    expect(check("http://app.localhost/")).rejects.toThrow("refused")
  })

  test("allows public IP literals", async () => {
    await check("https://8.8.8.8/")
    await check("https://[2606:4700:4700::1111]/")
  })

  test("an allowed host skips the address check, exact or by wildcard", async () => {
    await check("http://127.0.0.1:1/", ["127.0.0.1"])
    await check("http://localhost/", ["localhost"])
    await check("http://[::1]/", ["[::1]"])
    await check("http://a.localhost/", ["*.localhost"])
    expect(check("http://127.0.0.1/", ["example.com"])).rejects.toThrow("refused")
  })

  test("a name that does not resolve is an error the model can act on", async () => {
    expect(check("http://nonexistent.invalid/")).rejects.toThrow("Could not resolve")
  })
})
