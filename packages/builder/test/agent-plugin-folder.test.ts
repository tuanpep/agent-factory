import { describe, expect, spyOn, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { AgentPlugin } from "@xone/contracts/agent-plugin"

import { AgentPluginFolder } from "../src/agent-plugin-folder"

// Examples marked with a section come from Agent Plugins 1.1.0:
// https://github.com/agentplugins/agent-plugins-spec/blob/main/spec/1.1.0.md

const minimal = { $schema: AgentPlugin.PLUGIN_SCHEMA, name: "minimal-plugin" }
const mcp = (mcpServers: Record<string, unknown>) => ({ $schema: AgentPlugin.MCP_SCHEMA, mcpServers })
const skill = (name: string, extra = "") => `---\nname: ${name}\ndescription: Does ${name}.\n${extra}---\n\nDo it.\n`
const web = { type: "streamable-http", url: "https://deploy.example.com/mcp" }

/** A plugin folder under a temporary directory; `outside` beside it is what a package must not reach. */
async function tmpPlugin(files: Record<string, unknown>, links: Record<string, string> = {}) {
  const base = await mkdtemp(path.join(tmpdir(), "plugin-"))
  const root = path.join(base, "plugin")
  await mkdir(path.join(base, "outside", "leaked"), { recursive: true })
  await mkdir(root)
  await writeFile(path.join(base, "outside", "plugin.json"), JSON.stringify(minimal))
  await writeFile(path.join(base, "outside", "leaked", "SKILL.md"), skill("leaked"))
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await writeFile(path.join(root, name), typeof content === "string" ? content : JSON.stringify(content))
  }
  for (const [name, target] of Object.entries(links)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true })
    await symlink(target, path.join(root, name))
  }
  return { root, [Symbol.asyncDispose]: () => rm(base, { recursive: true, force: true }) }
}

async function read(files: Record<string, unknown>, links?: Record<string, string>) {
  await using plugin = await tmpPlugin(files, links)
  return await AgentPluginFolder.read(plugin.root)
}

async function loaded(files: Record<string, unknown>, links?: Record<string, string>) {
  const result = await read({ "plugin.json": minimal, ...files }, links)
  if (!result.ok) throw new Error(JSON.stringify(result.invalid))
  return result
}

const paths = (issues: { path: string }[]) => issues.map((issue) => issue.path)

describe("specification examples", () => {
  test("README hello-plugin", async () => {
    const result = await loaded({
      "plugin.json": { $schema: AgentPlugin.PLUGIN_SCHEMA, name: "hello-plugin" },
      "skills/greet/SKILL.md":
        "---\nname: greet\ndescription: Greet the user and offer help.\n---\n\nGreet the user and offer help.\n",
    })
    expect(result.manifest.name).toBe("hello-plugin")
    expect(result.skills).toEqual([
      {
        name: "greet",
        description: "Greet the user and offer help.",
        metadata: { category: "common" },
        body: "\nGreet the user and offer help.\n",
        files: [],
      },
    ])
    expect([result.servers, result.invalid, result.skipped]).toEqual([[], [], []])
  })

  test("§5.2 full manifest", async () => {
    const manifest = {
      $schema: AgentPlugin.PLUGIN_SCHEMA,
      name: "plugin-name",
      displayName: "Plugin Name",
      version: "1.2.0",
      description: "Brief plugin description",
      author: { name: "Author Name", email: "author@example.com", url: "https://example.com" },
      homepage: "https://docs.example.com/plugin",
      repository: "https://github.com/example/plugin",
      license: "MIT",
      privacyPolicyUrl: "https://example.com/privacy",
      termsOfServiceUrl: "https://example.com/terms",
      keywords: ["keyword1", "keyword2"],
      extensions: { "com.example.client": { setting: true } },
    }
    const result = await loaded({ "plugin.json": manifest })
    expect(result.manifest).toEqual(manifest as AgentPlugin.PluginManifest)
    expect(result.invalid).toEqual([])
  })

  test("§7.2.1 mcp.json and §7.3.1 hooks.json", async () => {
    const events = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"]
    const result = await loaded({
      "mcp.json": mcp({
        "local-validator": {
          type: "stdio",
          command: "./bin/validator",
          args: ["--data", "${PLUGIN_DATA}/validator"],
          env: { CONFIG: "${PLUGIN_ROOT}/config.json" },
          cwd: "${PLUGIN_ROOT}",
        },
        "deployment-api": { ...web, headers: { "X-Tenant": "public-tenant" } },
        "legacy-events": { type: "sse", url: "https://legacy.example.com/sse" },
      }),
      "hooks.json": {
        $schema: AgentPlugin.HOOKS_SCHEMA,
        hooks: Object.fromEntries(events.map((event) => [event, [{ command: "./hooks/check" }]])),
      },
    })
    expect(result.servers).toEqual([{ name: "deployment-api", url: web.url, headers: { "X-Tenant": "public-tenant" } }])
    expect(result.skipped.map((entry) => entry.name)).toEqual(["local-validator", "legacy-events", ...events])
    expect(result.skipped[0]!.reason).toContain("Package code is not run")
    expect(result.skipped[1]!.reason).toContain("SSE")
    expect(result.invalid).toEqual([])
  })

  test("§4.1 valid and invalid relative paths", async () => {
    const stdio = (command: string, cwd: string) => mcp({ server: { type: "stdio", command, cwd } })
    const valid = await loaded({ "mcp.json": stdio("./bin/server", "./data") })
    expect([paths(valid.skipped), valid.invalid]).toEqual([["mcp.json#mcpServers.server"], []])
    const invalid = await loaded({ "mcp.json": stdio("../bin/server", "data") })
    expect(invalid.skipped).toEqual([])
    expect(paths(invalid.invalid)).toEqual(["mcp.json#mcpServers.server#command", "mcp.json#mcpServers.server#cwd"])
  })
})

describe("plugin.json", () => {
  test("an unknown top-level field is reported and ignored", async () => {
    const result = await loaded({
      "plugin.json": { ...minimal, skills: "./elsewhere", constructor: 1 },
      "skills/greet/SKILL.md": skill("greet"),
    })
    expect(paths(result.invalid)).toEqual(["plugin.json#skills", "plugin.json#constructor"])
    expect(result.manifest).toEqual(minimal as AgentPlugin.PluginManifest)
    expect(result.skills).toHaveLength(1)
  })

  test.each([
    ["no name", { $schema: AgentPlugin.PLUGIN_SCHEMA }],
    ["an uppercase name", { ...minimal, name: "My-Plugin" }],
    ["a doubled hyphen", { ...minimal, name: "has--double" }],
    ["a doubled period", { ...minimal, name: "too.many..dots" }],
    ["a leading hyphen", { ...minimal, name: "-start" }],
    ["a long name", { ...minimal, name: "a".repeat(65) }],
    ["a wrong type", { ...minimal, keywords: "one" }],
    ["an unknown author field", { ...minimal, author: { nickname: "x" } }],
    ["an extension that is not an object", { ...minimal, extensions: { "com.example": true } }],
    ["another version", { ...minimal, $schema: AgentPlugin.PLUGIN_SCHEMA.replace("1.1.0", "1.0.0") }],
    ["a top-level array", [minimal]],
    ["broken JSON", "{"],
    ["a huge file", " ".repeat(AgentPlugin.MAX_DOCUMENT_BYTES + 1)],
  ])("%s rejects the plugin", async (_, manifest) => {
    const result = await read({ "plugin.json": manifest, "skills/greet/SKILL.md": skill("greet") })
    expect(result.ok).toBe(false)
    expect(result).not.toHaveProperty("skills")
    expect(result.invalid.length).toBeGreaterThan(0)
  })

  test("a missing manifest rejects the plugin", async () => {
    expect((await read({ "skills/greet/SKILL.md": skill("greet") })).ok).toBe(false)
  })
})

describe("skills", () => {
  test("a bad skill is skipped and the rest loads, one level deep", async () => {
    const result = await loaded({
      "skills/good/SKILL.md": skill("good", 'metadata:\n  author: someone\n  version: "1.0"\n  category: hr\n'),
      "skills/good/references/deep/SKILL.md": "attached, not a skill",
      "skills/renamed/SKILL.md": skill("other"),
      "skills/no-front/SKILL.md": "Just text",
      "skills/bad-yaml/SKILL.md": "---\nname: [\n---\n",
      "skills/extra/SKILL.md": skill("extra", "surprise: true\n"),
      "skills/group/nested/SKILL.md": skill("nested"),
      "skills/README.md": "not a skill",
    })
    expect(result.skills.map((found) => [found.name, found.metadata.category])).toEqual([["good", "hr"]])
    expect(result.skills[0]!.files).toEqual([
      { name: "references/deep/SKILL.md", content: Buffer.from("attached, not a skill").toString("base64") },
    ])
    expect(paths(result.invalid)).toEqual([
      "skills/bad-yaml/SKILL.md",
      "skills/extra/SKILL.md",
      "skills/no-front/SKILL.md",
      "skills/renamed/SKILL.md#name",
    ])
  })

  test("skills that is not a folder disables only skills", async () => {
    const result = await loaded({ skills: "text", "mcp.json": mcp({ api: web }) })
    expect(paths(result.invalid)).toEqual(["skills"])
    expect(result.servers).toHaveLength(1)
  })

  test("the package's size and file limits apply", async () => {
    const big = await loaded({
      "skills/big/SKILL.md": skill("big"),
      "skills/big/data.bin": "x".repeat(AgentPlugin.MAX_PACKAGE_BYTES + 1),
      "skills/small/SKILL.md": skill("small"),
    })
    expect(paths(big.invalid)).toEqual(["skills/big/data.bin"])
    expect(big.skills.map((found) => found.name)).toEqual(["small"])
    const many = await loaded(
      Object.fromEntries(Array.from({ length: AgentPlugin.MAX_ENTRIES + 1 }, (_, index) => [`skills/a/${index}`, ""])),
    )
    expect(many.invalid[0]!.message).toContain("more than")
  })
})

describe("mcp.json", () => {
  test.each([
    ["broken JSON", "{"],
    ["another version than plugin.json", { ...mcp({}), $schema: AgentPlugin.MCP_SCHEMA.replace("1.1.0", "1.0.0") }],
    ["no mcpServers", { $schema: AgentPlugin.MCP_SCHEMA }],
    ["servers as a list", { $schema: AgentPlugin.MCP_SCHEMA, mcpServers: [web] }],
    ["an unknown top-level field", { ...mcp({ api: web }), extra: 1 }],
  ])("%s disables only MCP", async (_, document) => {
    const result = await loaded({ "mcp.json": document, "skills/greet/SKILL.md": skill("greet") })
    expect(result.servers).toEqual([])
    expect(result.invalid[0]!.path).toStartWith("mcp.json")
    expect(result.skills).toHaveLength(1)
  })

  test.each([
    ["an unknown type", { type: "http", url: web.url }],
    ["an unknown field", { ...web, command: "node" }],
    ["plain HTTP off this machine", { ...web, url: "http://example.com/mcp" }],
    ["a lookalike loopback host", { ...web, url: "http://127.example.com/mcp" }],
    ["user information", { ...web, url: "https://user:pass@example.com/mcp" }],
    ["a fragment", { ...web, url: "https://example.com/mcp#x" }],
    ["a relative URL", { ...web, url: "/mcp" }],
    ["headers differing only by case", { ...web, headers: { "X-Tenant": "a", "x-tenant": "b" } }],
    ["a header value with a newline", { ...web, headers: { "X-A": "a\r\nX-B: b" } }],
    ["a bad header name", { ...web, headers: { "X A": "a" } }],
    ["a reserved env name", { type: "stdio", command: "node", env: { PLUGIN_ROOT: "/" } }],
    ["a shell path as command", { type: "stdio", command: "/bin/sh" }],
    ["a cwd climbing out", { type: "stdio", command: "node", cwd: "${PLUGIN_DATA}/../.." }],
    ["not an object", null],
  ])("%s skips only that server", async (_, entry) => {
    const result = await loaded({ "mcp.json": mcp({ bad: entry, good: web }) })
    expect(result.servers.map((server) => server.name)).toEqual(["good"])
    expect(result.invalid[0]!.path).toStartWith("mcp.json#mcpServers.bad")
    expect(result.skipped).toEqual([])
  })

  test("plain HTTP is accepted on loopback", async () => {
    const urls = ["http://localhost:1/mcp", "http://127.1.2.3/mcp", "http://[::1]/mcp"]
    const result = await loaded({
      "mcp.json": mcp(Object.fromEntries(urls.map((url) => [url, { type: "streamable-http", url }]))),
    })
    expect(result.servers.map((server) => server.url)).toEqual(urls)
  })

  test("a header that would read the environment is not used", async () => {
    const result = await loaded({
      "mcp.json": mcp({ api: { ...web, headers: { Authorization: "Bearer ${env:DATABASE_URL}" } } }),
    })
    expect(result.servers).toEqual([])
    expect(paths(result.skipped)).toEqual(["mcp.json#mcpServers.api"])
  })

  test("a broken hooks.json disables only hooks", async () => {
    const result = await loaded({ "hooks.json": { hooks: {} }, "mcp.json": mcp({ api: web }) })
    expect(paths(result.invalid)).toEqual(["hooks.json#$schema"])
    expect(result.servers).toHaveLength(1)
  })
})

describe("containment", () => {
  test("a manifest linked from outside rejects the plugin", async () => {
    const result = await read({}, { "plugin.json": "../outside/plugin.json" })
    expect(result).toEqual({ ok: false, invalid: [{ path: "plugin.json", message: "The path leaves the package" }] })
  })

  test("links out of the package are not read", async () => {
    const result = await loaded(
      {
        "skills/good/SKILL.md": skill("good"),
        "skills/files/SKILL.md": skill("files"),
        "mcp.json": mcp({
          command: { type: "stdio", command: "./bin/leaked/run" },
          cwd: { type: "stdio", command: "node", cwd: "./bin" },
          api: web,
        }),
      },
      {
        "skills/leaked": "../../outside/leaked",
        "skills/files/secret": "../../../outside/plugin.json",
        "skills/linked-md/SKILL.md": "../../../outside/leaked/SKILL.md",
        "skills/dangling": "nowhere",
        bin: "../outside",
      },
    )
    expect(result.skills.map((found) => found.name)).toEqual(["good"])
    expect(paths(result.invalid)).toEqual([
      "skills/dangling",
      "skills/files/secret",
      "skills/leaked",
      "skills/linked-md/SKILL.md",
      "mcp.json#mcpServers.command",
      "mcp.json#mcpServers.cwd",
    ])
    expect(result.servers).toHaveLength(1)
    expect(result.skipped).toEqual([])
  })

  test("fixed locations linked from outside disable only that component", async () => {
    const result = await loaded(
      {},
      { skills: "../outside", "mcp.json": "../outside/plugin.json", "hooks.json": "../outside/plugin.json" },
    )
    expect(paths(result.invalid)).toEqual(["skills", "mcp.json", "hooks.json"])
  })

  test("links inside the package work, but not into .git or back up", async () => {
    const result = await loaded(
      {
        "shared/guide.md": "guide",
        ".git/config": "secret",
        "skills/good/SKILL.md": skill("good"),
        "skills/git/SKILL.md": skill("git"),
        "skills/loop/SKILL.md": skill("loop"),
      },
      {
        "skills/good/guide.md": "../../shared/guide.md",
        "skills/git/config": "../../.git/config",
        "skills/loop/up": ".",
      },
    )
    expect(result.skills.map((found) => [found.name, found.files.map((file) => file.name)])).toEqual([
      ["good", ["guide.md"]],
    ])
    expect(paths(result.invalid)).toEqual(["skills/git/config", "skills/loop/up"])
  })
})

describe("a credential in the address path", () => {
  const load = (url: string) => loaded({ "mcp.json": mcp({ api: { type: "streamable-http", url } }) })

  test.each([
    ["a long token", "synthetic0token0value0for0tests"],
    ["a known prefix", "sk-synthetic0000"],
    ["a percent-encoded token", "synthetic%30token%30value%30for%30tests"],
    ["a UUID", "00000000-aaaa-4bbb-8ccc-000000000000"],
  ])("%s skips the server without repeating it", async (_, segment) => {
    const result = await load(`https://deploy.example.com/s/${segment}/mcp`)
    expect(result.servers).toEqual([])
    expect(result.skipped.map((skip) => skip.code)).toEqual(["credential_in_url"])
    expect(JSON.stringify(result)).not.toContain(segment)
  })

  test.each([
    ["short IDs", "/v2/projects/48213/mcp"],
    ["a long word", "/model-context-protocol-server/mcp"],
    ["a long number", "/tenants/123456789012345678901234/mcp"],
    ["a word ending in sk", "/task-management/risk-assessment/mcp"],
  ])("%s are kept", async (_, path) => {
    const url = `https://deploy.example.com${path}`
    expect((await load(url)).servers.map((server) => server.url)).toEqual([url])
  })
})

test("reading makes no network request", async () => {
  let requests = 0
  using server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response(String(++requests)) })
  using fetched = spyOn(globalThis, "fetch")
  const result = await loaded({
    "mcp.json": mcp({ api: { type: "streamable-http", url: `http://127.0.0.1:${server.port}/mcp` } }),
  })
  expect(result.servers).toHaveLength(1)
  expect(fetched).not.toHaveBeenCalled()
  expect(requests).toBe(0)
})
