import { describe, expect, test } from "bun:test"

import { SsoResult } from "../src/sso-result"

describe("SsoResult", () => {
  test("merges a result into an existing query and hash, replacing an older one", () => {
    expect(SsoResult.append("/", { linked: true })).toBe("/?ssoLinked=1")
    expect(SsoResult.append("/agents?tab=runs#top", { linked: true })).toBe("/agents?tab=runs&ssoLinked=1#top")
    expect(SsoResult.append("/x?ssoLinked=1&a=1", { linked: false, error: "cancelled" })).toBe(
      "/x?a=1&ssoError=cancelled",
    )
    expect(SsoResult.append("/x?ssoError=failed", { linked: true })).toBe("/x?ssoLinked=1")
  })

  test("reads only known values and strips both parameters", () => {
    expect(SsoResult.read("?ssoLinked=1")).toEqual({ linked: true })
    expect(SsoResult.read("?ssoError=already_linked")).toEqual({ linked: false, error: "already_linked" })
    for (const search of ["", "?ssoLinked=yes", "?ssoError=%3Cscript%3E", "?other=1"])
      expect(SsoResult.read(search)).toBeUndefined()
    expect(SsoResult.present("?ssoError=nope")).toBe(true)
    expect(SsoResult.present("?chat=1")).toBe(false)
    expect(SsoResult.strip("https://site.test/?chat=1&ssoError=nope&ssoLinked=1#end")).toBe("/?chat=1#end")
  })
})
