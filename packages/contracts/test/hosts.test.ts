import { describe, expect, test } from "bun:test"

import { Hosts } from "../src/hosts"

describe("Hosts", () => {
  test("blank means the local defaults", () => {
    expect(Hosts.parse(undefined)).toEqual(Hosts.DEFAULT)
    expect(Hosts.parse(" , ")).toEqual(Hosts.DEFAULT)
    expect(Hosts.parse("Server, localhost:3000")).toEqual(["server", "localhost:3000"])
  })

  test("local names pass with any port, others do not", () => {
    const list = Hosts.DEFAULT
    for (const host of ["localhost", "localhost:3000", "127.0.0.1:3001", "[::1]", "[::1]:3002", "LOCALHOST:1"])
      expect(Hosts.allowed(host, list)).toBe(true)
    for (const host of [
      "evil.example",
      "evil.example:3000",
      "localhost.evil.example",
      "127.0.0.1.evil.example",
      null,
      "",
    ])
      expect(Hosts.allowed(host, list)).toBe(false)
  })

  test("a value that would name another host in a URL never matches", () => {
    for (const host of [
      "localhost:80@evil.example",
      "localhost:@evil.example",
      "localhost:1/../x",
      "localhost:1#x",
      "localhost:1?x",
      "[::1]@evil.example",
      "[::1]:1@evil.example",
    ])
      expect(Hosts.allowed(host, Hosts.DEFAULT)).toBe(false)
  })

  test("an entry with a port matches only that port", () => {
    expect(Hosts.allowed("app.example:8080", ["app.example:8080"])).toBe(true)
    expect(Hosts.allowed("app.example:9", ["app.example:8080"])).toBe(false)
  })

  test("a state-changing call from another origin is refused", () => {
    const base = { host: "localhost:3002" }
    const list = Hosts.DEFAULT
    expect(Hosts.refusal({ ...base, method: "POST", origin: "http://localhost:3002" }, list)).toBeUndefined()
    expect(Hosts.refusal({ ...base, method: "POST", origin: null }, list)).toBeUndefined()
    expect(Hosts.refusal({ ...base, method: "GET", origin: "https://evil.example" }, list)).toBeUndefined()
    expect(Hosts.refusal({ ...base, method: "POST", origin: "https://evil.example" }, list)).toBe(
      "Origin is not allowed",
    )
    expect(Hosts.refusal({ ...base, method: "DELETE", origin: "null" }, list)).toBe("Origin is not allowed")
    expect(Hosts.refusal({ host: "evil.example", method: "GET", origin: null }, list)).toBe("Host is not allowed")
  })
})
