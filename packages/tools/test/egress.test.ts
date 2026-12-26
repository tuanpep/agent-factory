import { describe, expect, test } from "bun:test"

import { Egress } from "../src/egress"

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
    // NAT64 well-known prefix (RFC 6052) embedding an internal IPv4 target.
    "64:ff9b::127.0.0.1",
    "64:ff9b::a00:1",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::c0a8:101",
    // NAT64 local-use prefix (RFC 8215) is not globally reachable, whatever it embeds.
    "64:ff9b:1::808:808",
    "64:ff9b:1:ffff:ffff:ffff:ffff:ffff",
    // 6to4 embedding an internal IPv4 target.
    "2002:7f00:1::",
    "2002:a00:1::1",
    "2002:a9fe:a9fe::",
    "2002:ac10:1::",
    "2002:c0a8:101:1:2:3:4:5",
    // IPv4-compatible (::/96) embedding an internal IPv4 target.
    "::127.0.0.1",
    "::a00:1",
    "::169.254.169.254",
    "::c0a8:101",
    // SIIT IPv4-translated (::ffff:0:0:0/96) embedding an internal IPv4 target.
    "::ffff:0:127.0.0.1",
    "::ffff:0:a00:1",
    "::ffff:0:a9fe:a9fe",
    // Teredo (2001::/32): internal server, then internal client (stored with its bits inverted).
    "2001:0:a00:1::f7f7:f7f7",
    "2001:0:808:808::80ff:fffe",
    "2001:0:808:808:8000:63bf:f5ff:fffe",
    "2001::",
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
    "64:ff9b::8.8.8.8",
    "64:ff9b::101:101",
    "2002:808:808::1",
    // Neighbours of the translation prefixes are ordinary addresses.
    "64:ff9b:2::a00:1",
    "64:ff9b::1:a00:1",
    "2003:a00:1::1",
    // IPv4-compatible, SIIT and Teredo forms of public addresses.
    "::8.8.8.8",
    "::ffff:0:8.8.8.8",
    "2001:0:808:808::f7f7:f7f7",
    // Neighbours of those prefixes are ordinary addresses.
    "::1:0:a00:1",
    "::ffff:1:a00:1",
    "2001:1:a00:1::1",
  ])("allows %s", (address) => expect(Egress.blocked(address)).toBe(false))
})

describe("Egress.matches", () => {
  test("wildcards match subdomains only and exact hosts ignore case", () => {
    expect(Egress.matches("api.example.com", "API.example.com")).toBe(true)
    expect(Egress.matches("*.example.com", "api.example.com")).toBe(true)
    expect(Egress.matches("*.example.com", "example.com")).toBe(false)
    expect(Egress.matches("*.example.com", "evilexample.com")).toBe(false)
  })
})

describe("Egress.inspect", () => {
  const inspect = (url: string, policy?: Egress.Policy) => Egress.inspect(new URL(url), policy)

  test("refuses internal IP literals, including bracketed and mapped IPv6", async () => {
    for (const url of [
      "http://127.0.0.1/",
      "http://[::1]:8080/",
      "http://[::ffff:127.0.0.1]/",
      "http://169.254.169.254/latest/meta-data",
      "http://2130706433/",
      "http://[fe80::1]/",
      "http://[64:ff9b::169.254.169.254]/latest/meta-data",
      "http://[64:ff9b:1::a00:1]/",
      "http://[2002:7f00:1::]:8080/",
      "http://[::127.0.0.1]/",
      "http://[::ffff:0:169.254.169.254]/latest/meta-data",
      "http://[2001:0:808:808::80ff:fffe]/",
    ]) {
      await expect(inspect(url)).rejects.toThrow("refused")
    }
  })

  test("refuses localhost and subdomains of it", async () => {
    await expect(inspect("http://localhost:3000/")).rejects.toThrow("local machine")
    await expect(inspect("http://app.localhost/")).rejects.toThrow("refused")
  })

  test("allows public IP literals and returns their classified addresses", async () => {
    await expect(inspect("https://8.8.8.8/")).resolves.toEqual({
      host: "8.8.8.8",
      addresses: [{ address: "8.8.8.8", family: 4 }],
    })
    await expect(inspect("https://[2606:4700:4700::1111]/")).resolves.toMatchObject({
      addresses: [{ address: "2606:4700:4700::1111", family: 6 }],
    })
  })

  test("allowHosts narrows public hosts and never approves internal addresses", async () => {
    await expect(inspect("http://127.0.0.1:1/", { allowHosts: ["127.0.0.1"] })).rejects.toThrow("refused")
    await expect(inspect("http://localhost/", { allowHosts: ["localhost"] })).rejects.toThrow("local machine")
    await expect(inspect("http://[::1]/", { allowHosts: ["[::1]"] })).rejects.toThrow("refused")
    await expect(inspect("http://a.localhost/", { allowHosts: ["*.localhost"] })).rejects.toThrow("refused")
    await expect(inspect("http://127.0.0.1/", { allowHosts: ["example.com"] })).rejects.toThrow("is not allowed")
    await expect(inspect("https://8.8.8.8/", { allowHosts: ["example.com"] })).rejects.toThrow("is not allowed")
  })

  test("approvedInternalHosts is the operator-only way to reach internal hosts", async () => {
    await expect(inspect("http://127.0.0.1:1/", { approvedInternalHosts: ["127.0.0.1"] })).resolves.toMatchObject({
      addresses: [{ address: "127.0.0.1", family: 4 }],
    })
    await expect(inspect("http://localhost/", { approvedInternalHosts: ["localhost"] })).resolves.toMatchObject({
      host: "localhost",
    })
    await expect(inspect("http://[::1]/", { approvedInternalHosts: ["[::1]"] })).resolves.toMatchObject({
      addresses: [{ address: "::1", family: 6 }],
    })
    // Approval does not bypass an author's host restriction.
    await expect(
      inspect("http://127.0.0.1:1/", { allowHosts: ["example.com"], approvedInternalHosts: ["127.0.0.1"] }),
    ).rejects.toThrow("is not allowed")
  })

  test("a name that does not resolve is an error the model can act on", async () => {
    await expect(inspect("http://nonexistent.invalid/")).rejects.toThrow("Could not resolve")
  })

  test("refuses schemes other than http and https", async () => {
    await expect(inspect("file:///etc/passwd")).rejects.toThrow("Only http and https")
  })
})
