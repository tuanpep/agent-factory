import { expect, test } from "bun:test"
import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"

import { userSession } from "../../server/test/lib/client"
import { runCli, startFactory } from "./lib/harness"

async function json<T>(result: { stdout: string; stderr: string; exitCode: number }): Promise<T> {
  if (result.exitCode !== 0) throw new Error(`${result.stderr}\n${result.stdout}`)
  return JSON.parse(result.stdout) as T
}

const skillMarkdown = (body: string) =>
  `---\nname: leave-policy\ndescription: Answers questions about employee leave.\nmetadata:\n  category: hr\n---\n${body}`

const promptMarkdown = (body: string) =>
  `---\nname: system-rules\ndescription: Shared instructions for support agents.\nmetadata:\n  category: support\n---\n${body}`

const policyYaml = `apiVersion: xone.dev/policy/v1
name: spend-approval
description: Ask before spending money.
category: finance
rules:
  payment_*:
    "*": ask
    "receipt*.md": allow
  read_file: allow
noRemember:
  - payment_create
`

const agentYaml = (prompt: string) => `apiVersion: xone.dev/agent/v1
name: travel-planner
description: Plans trips within policy.
category: travel
prompt: ${JSON.stringify(prompt)}
prompts:
  - { prompt: system-rules, label: production }
skills:
  - { skill: leave-policy, label: production }
policies:
  - { policy: spend-approval, label: production }
`

test("skill, prompt, policy and agent validate, push, diff, pull and promote", async () => {
  await using factory = await startFactory()
  const dir = factory.directory

  // Skill folder with an attached file.
  const skillDir = path.join(dir, "leave-policy")
  await mkdir(skillDir, { recursive: true })
  await Bun.write(path.join(skillDir, "SKILL.md"), skillMarkdown("# Leave policy\n\nAsk HR.\n"))
  await Bun.write(path.join(skillDir, "handbook.txt"), "Employee handbook\n")
  const validSkill = await runCli(factory, dir, ["skill", "validate", "leave-policy", "--json"])
  expect(await json<{ local: { ok: boolean } }>(validSkill)).toMatchObject({ local: { ok: true } })

  const badSkill = path.join(dir, "bad-skill")
  await mkdir(badSkill, { recursive: true })
  await Bun.write(
    path.join(badSkill, "SKILL.md"),
    "---\nname: bad-skill\nmetadata:\n  category: common\n---\nNo description.\n",
  )
  const invalidSkill = await runCli(factory, dir, ["skill", "validate", "bad-skill"])
  expect(invalidSkill.exitCode).toBe(1)
  expect(invalidSkill.stderr).toContain("description")

  const pushedSkill = await json<{ kind: string; created: boolean; detail: { id: string; spec: { body: string } } }>(
    await runCli(factory, dir, ["skill", "push", "leave-policy", "--json"]),
  )
  expect(pushedSkill).toMatchObject({
    kind: "skill",
    created: true,
    detail: {
      kind: "skill",
      name: "leave-policy",
      category: "hr",
      spec: { body: "# Leave policy\n\nAsk HR.\n" },
    },
  })
  const skillID = pushedSkill.detail.id
  expect(await factory.client.registry.versions(skillID)).toEqual([])
  const unpublishedDiff = await runCli(factory, dir, ["skill", "diff", "leave-policy"])
  expect(unpublishedDiff.exitCode).toBe(1)
  expect(unpublishedDiff.stderr).toContain("has no published version")

  const promotedSkill = await json<{ kind: string; id: string; name: string; version: number }>(
    await runCli(factory, dir, ["skill", "promote", "leave-policy", "--changelog", "First", "--json"]),
  )
  expect(promotedSkill).toEqual({ kind: "skill", id: skillID, name: "leave-policy", version: 1 })
  expect((await factory.client.registry.versions(skillID)).map((entry) => [entry.version, entry.changelog])).toEqual([
    [1, "First"],
  ])
  expect((await runCli(factory, dir, ["skill", "diff", "leave-policy"])).exitCode).toBe(0)

  const updatedBody = "# Leave policy\n\nUpdated rules.\n"
  await Bun.write(path.join(skillDir, "SKILL.md"), skillMarkdown(updatedBody))
  const changedSkill = await json<{
    itemID: string
    kind: string
    publishedVersion: number
    differences: unknown[]
  }>(
    await runCli(factory, dir, ["skill", "diff", "leave-policy", "--json"]).then(async (result) => {
      expect(result.exitCode).toBe(1)
      return { ...result, exitCode: 0 }
    }),
  )
  expect(changedSkill).toMatchObject({
    itemID: skillID,
    kind: "skill",
    publishedVersion: 1,
    differences: [{ kind: "changed", path: ["body"], before: "# Leave policy\n\nAsk HR.\n", after: updatedBody }],
  })

  const updatedPush = await json<{ created: boolean; detail: { id: string; spec: { body: string } } }>(
    await runCli(factory, dir, ["skill", "push", "leave-policy", "--json"]),
  )
  expect(updatedPush).toMatchObject({ created: false, detail: { id: skillID, spec: { body: updatedBody } } })
  expect((await factory.client.registry.versions(skillID)).map((entry) => entry.version)).toEqual([1])

  const stale = await runCli(factory, dir, ["skill", "push", "leave-policy", "--expected-draft-revision", "1"])
  expect(stale.exitCode).toBe(1)
  expect(stale.stderr).toContain("Draft is at revision 3; expected 1")

  const promotedAgain = await json<{ version: number }>(
    await runCli(factory, dir, ["skill", "promote", "leave-policy", "--json"]),
  )
  expect(promotedAgain.version).toBe(2)

  const pulledSkill = await runCli(factory, dir, [
    "skill",
    "pull",
    "leave-policy",
    "--version",
    "1",
    "--out",
    "pulled-skill",
  ])
  expect(pulledSkill.exitCode).toBe(0)
  const pulledMarkdown = await readFile(path.join(dir, "pulled-skill", "SKILL.md"), "utf8")
  expect(pulledMarkdown).toContain("name: leave-policy")
  expect(pulledMarkdown).toContain("# Leave policy\n\nAsk HR.\n")
  expect(pulledMarkdown).toContain("version")
  expect(await readFile(path.join(dir, "pulled-skill", "handbook.txt"), "utf8")).toBe("Employee handbook\n")

  const pulledSkillZip = await runCli(factory, dir, [
    "skill",
    "pull",
    "leave-policy",
    "--version",
    "2",
    "--out",
    "leave-policy.zip",
  ])
  expect(pulledSkillZip.exitCode).toBe(0)
  const zipPush = await runCli(factory, dir, ["skill", "push", "leave-policy.zip", "--json"])
  expect(await json<{ created: boolean; detail: { id: string } }>(zipPush)).toMatchObject({
    created: false,
    detail: { id: skillID },
  })

  // Prompt Markdown file.
  await Bun.write(path.join(dir, "system-rules.md"), promptMarkdown("You are a helpful support agent.\n"))
  expect((await runCli(factory, dir, ["prompt", "validate", "system-rules.md"])).exitCode).toBe(0)
  const pushedPrompt = await json<{ created: boolean; detail: { id: string; spec: { body: string } } }>(
    await runCli(factory, dir, ["prompt", "push", "system-rules.md", "--json"]),
  )
  expect(pushedPrompt).toMatchObject({
    created: true,
    detail: {
      kind: "prompt",
      name: "system-rules",
      category: "support",
      spec: { body: "You are a helpful support agent.\n" },
    },
  })
  const promptID = pushedPrompt.detail.id
  expect(
    await json<{ kind: string; version: number }>(
      await runCli(factory, dir, ["prompt", "promote", "system-rules", "--changelog", "First", "--json"]),
    ),
  ).toMatchObject({ kind: "prompt", version: 1 })
  expect((await runCli(factory, dir, ["prompt", "diff", "system-rules.md"])).exitCode).toBe(0)
  await Bun.write(path.join(dir, "system-rules.md"), promptMarkdown("You are a very helpful support agent.\n"))
  const promptDiff = await runCli(factory, dir, ["prompt", "diff", "system-rules.md", "--json"])
  expect(promptDiff.exitCode).toBe(1)
  expect(JSON.parse(promptDiff.stdout)).toMatchObject({
    itemID: promptID,
    differences: [
      {
        kind: "changed",
        path: ["body"],
        before: "You are a helpful support agent.\n",
        after: "You are a very helpful support agent.\n",
      },
    ],
  })
  const pulledPrompt = await runCli(factory, dir, ["prompt", "pull", "system-rules", "--version", "1"])
  expect(pulledPrompt.exitCode).toBe(0)
  expect(pulledPrompt.stdout).toContain("name: system-rules")
  expect(pulledPrompt.stdout).toContain("You are a helpful support agent.")

  // Policy YAML file.
  await Bun.write(path.join(dir, "spend-approval.yaml"), policyYaml)
  expect((await runCli(factory, dir, ["policy", "validate", "spend-approval.yaml"])).exitCode).toBe(0)
  const badPolicy = path.join(dir, "bad-policy.yaml")
  await Bun.write(badPolicy, policyYaml.replace("xone.dev/policy/v1", "xone.dev/policy/v2"))
  const invalidPolicy = await runCli(factory, dir, ["policy", "validate", "bad-policy.yaml"])
  expect(invalidPolicy.exitCode).toBe(1)
  expect(invalidPolicy.stderr).toContain("apiVersion")
  const pushedPolicy = await json<{ created: boolean; detail: { id: string } }>(
    await runCli(factory, dir, ["policy", "push", "spend-approval.yaml", "--json"]),
  )
  expect(pushedPolicy.created).toBe(true)
  const policyID = pushedPolicy.detail.id
  expect(
    await json<{ kind: string; version: number }>(
      await runCli(factory, dir, ["policy", "promote", "spend-approval", "--json"]),
    ),
  ).toMatchObject({ kind: "policy", version: 1 })
  const pulledPolicy = await runCli(factory, dir, [
    "policy",
    "pull",
    "spend-approval",
    "--version",
    "1",
    "--format",
    "json",
  ])
  expect(pulledPolicy.exitCode).toBe(0)
  expect(JSON.parse(pulledPolicy.stdout)).toMatchObject({
    apiVersion: "xone.dev/policy/v1",
    name: "spend-approval",
    version: 1,
    category: "finance",
    rules: { "payment_*": { "*": "ask", "receipt*.md": "allow" }, read_file: "allow" },
    noRemember: ["payment_create"],
  })

  // Agent YAML file referencing the parts by name.
  await Bun.write(path.join(dir, "travel-planner.yaml"), agentYaml("You are the travel planner.\n"))
  expect((await runCli(factory, dir, ["agent", "validate", "travel-planner.yaml"])).exitCode).toBe(0)
  const pushedAgent = await json<{
    created: boolean
    detail: {
      id: string
      prompts: { prompt: string; label: string }[]
      skills: { skill: string; label: string }[]
      policies: { policy: string; label: string }[]
    }
  }>(
    await runCli(factory, dir, [
      "agent",
      "push",
      "travel-planner.yaml",
      "--json",
      "--owner",
      (await factory.client.auth.me()).id,
      "--purpose",
      "Plan trips.",
    ]),
  )
  expect(pushedAgent).toMatchObject({
    created: true,
    detail: {
      name: "travel-planner",
      prompts: [{ prompt: promptID, label: "production" }],
      skills: [{ skill: skillID, label: "production" }],
      policies: [{ policy: policyID, label: "production" }],
    },
  })
  const agentID = pushedAgent.detail.id
  expect(await factory.client.agent.versions(agentID)).toEqual([])
  const unpublishedAgentDiff = await runCli(factory, dir, ["agent", "diff", "travel-planner.yaml"])
  expect(unpublishedAgentDiff.exitCode).toBe(1)
  expect(unpublishedAgentDiff.stderr).toContain("has no published version")

  // The standalone form with the kind first also works.
  const promotedAgent = await json<{ kind: string; id: string; version: number }>(
    await runCli(factory, dir, ["promote", "agent", "travel-planner", "--changelog", "First", "--json"]),
  )
  expect(promotedAgent).toMatchObject({ kind: "agent", id: agentID, version: 1 })
  expect((await runCli(factory, dir, ["agent", "diff", "travel-planner.yaml"])).exitCode).toBe(0)
  expect((await factory.client.agent.versions(agentID)).map((entry) => [entry.version, entry.changelog])).toEqual([
    [1, "First"],
  ])

  await Bun.write(path.join(dir, "travel-planner.yaml"), agentYaml("You are the upgraded travel planner.\n"))
  const agentDiff = await runCli(factory, dir, ["agent", "diff", "travel-planner.yaml", "--json"])
  expect(agentDiff.exitCode).toBe(1)
  expect(JSON.parse(agentDiff.stdout)).toMatchObject({
    agentID,
    publishedVersion: 1,
    differences: [
      {
        kind: "changed",
        path: ["prompt"],
        before: "You are the travel planner.\n",
        after: "You are the upgraded travel planner.\n",
      },
    ],
  })
  expect((await runCli(factory, dir, ["agent", "pull", "travel-planner"])).stdout).toContain(
    "apiVersion: xone.dev/agent/v1",
  )

  const lockedPull = await runCli(factory, dir, [
    "agent",
    "pull",
    "travel-planner",
    "--lock",
    "--format",
    "json",
    "--out",
    "locked-agent.json",
  ])
  expect(lockedPull.exitCode).toBe(0)
  const locked = JSON.parse(await readFile(path.join(dir, "locked-agent.json"), "utf8")) as {
    lock: { kind: string; name: string; label?: string; version: number; hash: string }[]
  }
  expect(locked.lock.map((entry) => [entry.kind, entry.name, entry.version])).toEqual([
    ["prompt", "system-rules", 1],
    ["skill", "leave-policy", 2],
    ["policy", "spend-approval", 1],
  ])
  expect((await runCli(factory, dir, ["agent", "push", "locked-agent.json", "--locked", "--json"])).exitCode).toBe(0)
  const tampered = {
    ...locked,
    lock: locked.lock.map((entry, index) => (index === 0 ? { ...entry, hash: "0".repeat(64) } : entry)),
  }
  await Bun.write(path.join(dir, "tampered-agent.json"), JSON.stringify(tampered))
  const refusedLocked = await runCli(factory, dir, ["agent", "push", "tampered-agent.json", "--locked"])
  expect(refusedLocked.exitCode).toBe(1)
  expect(refusedLocked.stderr).toContain("does not match the lock hash")

  // Promoting needs the same admin rights as Studio.
  const contributor = await userSession(factory.url, factory.identity, {
    email: "contributor-cli@example.test",
    name: "Contributor",
  })
  const denied = await runCli(factory, dir, ["prompt", "promote", "system-rules", "--json"], {
    env: { XONE_TOKEN: contributor.token },
  })
  expect(denied.exitCode).toBe(1)
  expect(denied.stderr).toContain("Admin role required")
}, 30000)

test("a skill folder with subfolders survives push and pull", async () => {
  await using factory = await startFactory()
  const dir = factory.directory
  await mkdir(path.join(dir, "leave-policy/scripts"), { recursive: true })
  await Bun.write(path.join(dir, "leave-policy/SKILL.md"), skillMarkdown("Ask HR.\n"))
  await Bun.write(path.join(dir, "leave-policy/scripts/days.py"), "print(20)\n")

  expect((await runCli(factory, dir, ["skill", "push", "leave-policy"])).exitCode).toBe(0)
  expect((await runCli(factory, dir, ["skill", "promote", "leave-policy"])).exitCode).toBe(0)
  expect((await runCli(factory, dir, ["skill", "diff", "leave-policy"])).exitCode).toBe(0)
  const pulled = await runCli(factory, dir, ["skill", "pull", "leave-policy", "--out", "pulled"])
  expect(pulled.exitCode).toBe(0)
  expect(await readFile(path.join(dir, "pulled/scripts/days.py"), "utf8")).toBe("print(20)\n")
})
