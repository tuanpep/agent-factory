import { describe, expect, test } from "bun:test"

import { AgentSpec } from "@xone/contracts/agent-spec"
import { Registry } from "@xone/contracts/registry"
import { Toolbox } from "@xone/contracts/toolbox"

import { Hash } from "../src/hash"
import { Revision } from "../src/revision"

const stamps = { createdAt: "2026-12-14T00:00:00.000Z", updatedAt: "2026-12-14T00:00:00.000Z" }
const skillID = "skl_00000000-0000-7000-8000-000000000001"
const promptID = "prm_00000000-0000-7000-8000-000000000001"
const policyID = "pol_00000000-0000-7000-8000-000000000001"
const agentID = "agt_00000000-0000-7000-8000-000000000001"

function skillFile(index: number, overrides: object = {}): Registry.SkillFile {
  return Registry.SkillFile.parse({
    id: `fil_00000000-0000-7000-8000-00000000000${index}`,
    name: `file-${index}.pdf`,
    contentType: "application/pdf",
    size: 100 + index,
    chars: 10 + index,
    uploadedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  })
}

function skillItem(overrides: object = {}): Registry.Of<"skill"> {
  return Registry.Item.parse({
    kind: "skill",
    id: skillID,
    name: "travel-policy",
    description: "Read before booking travel",
    spec: { body: "Economy under 6 hours.", files: [skillFile(1)] },
    ...stamps,
    ...overrides,
  }) as Registry.Of<"skill">
}

function promptItem(overrides: object = {}): Registry.Of<"prompt"> {
  return Registry.Item.parse({
    kind: "prompt",
    id: promptID,
    name: "intro",
    description: "Say hello",
    spec: { body: "You are helpful." },
    ...stamps,
    ...overrides,
  }) as Registry.Of<"prompt">
}

function policyItem(overrides: object = {}): Registry.Of<"policy"> {
  return Registry.Item.parse({
    kind: "policy",
    id: policyID,
    name: "ceiling",
    description: "Cap every agent",
    spec: { rules: { "*": "ask" }, noRemember: [] },
    ...stamps,
    ...overrides,
  }) as Registry.Of<"policy">
}

function agentSpec(overrides: object = {}): AgentSpec.Info {
  return AgentSpec.Info.parse({
    id: agentID,
    name: "researcher",
    prompt: "Find sources.",
    ...overrides,
  })
}

describe("canonical content hashes", () => {
  test("the canonical form ignores object key order", () => {
    expect(Hash.canonical({ a: 1, b: { c: 2, d: 3 } })).toBe(Hash.canonical({ b: { d: 3, c: 2 }, a: 1 }))
    expect(Hash.sha256({ a: 1, b: 2 })).toBe(Hash.sha256({ b: 2, a: 1 }))
  })

  test("a prompt hashes its spec, not its metadata", () => {
    const base = promptItem()
    const renamed = promptItem({
      id: "prm_00000000-0000-7000-8000-000000000002",
      name: "other",
      description: "Changed description",
      category: "finance",
      createdAt: "2026-12-15T00:00:00.000Z",
      updatedAt: "2026-12-15T00:00:00.000Z",
    })
    expect(Hash.item(base)).toBe(Hash.sha256(base.spec))
    expect(Hash.item(renamed)).toBe(Hash.item(base))
    expect(Hash.item(promptItem({ spec: { body: "Different." } }))).not.toBe(Hash.item(base))
  })

  test("a policy hashes its rules and noRemember list", () => {
    const base = policyItem()
    expect(Hash.item(base)).toBe(Hash.sha256(base.spec))
    expect(Hash.item(policyItem({ spec: { rules: { "*": "deny" }, noRemember: [] } }))).not.toBe(Hash.item(base))
    expect(Hash.item(policyItem({ spec: { rules: { "*": "ask" }, noRemember: ["pay"] } }))).not.toBe(Hash.item(base))
  })

  test("a skill hashes body, description and every file's content hash", () => {
    const base = skillItem()
    expect(Hash.item(base)).toBe(
      Hash.sha256({
        description: base.description,
        body: base.spec.body,
        files: [{ name: "file-1.pdf", hash: Hash.file(base.spec.files[0]!) }],
      }),
    )
    expect(Hash.item(skillItem({ description: "New description" }))).not.toBe(Hash.item(base))
    expect(Hash.item(skillItem({ spec: { body: "New body.", files: base.spec.files } }))).not.toBe(Hash.item(base))
    expect(
      Hash.item(
        skillItem({
          spec: { body: base.spec.body, files: [skillFile(1, { chars: 999, size: 999 })] },
        }),
      ),
    ).not.toBe(Hash.item(base))
    expect(
      Hash.item(
        skillItem({
          spec: { body: base.spec.body, files: [...base.spec.files, skillFile(2)] },
        }),
      ),
    ).not.toBe(Hash.item(base))

    // Item metadata and file order do not change the content hash.
    expect(
      Hash.item(
        skillItem({
          id: "skl_00000000-0000-7000-8000-000000000002",
          name: "renamed",
          category: "finance",
          updatedAt: "2026-12-15T00:00:00.000Z",
        }),
      ),
    ).toBe(Hash.item(base))
    const twoFiles = [skillFile(2), skillFile(1)]
    expect(Hash.item(skillItem({ spec: { body: base.spec.body, files: twoFiles } }))).toBe(
      Hash.item(skillItem({ spec: { body: base.spec.body, files: [...twoFiles].reverse() } })),
    )
  })

  test("an agent hashes its spec as written, ignoring an empty scoring list", () => {
    const spec = agentSpec()
    const { scoring, ...withoutScoring } = spec
    expect(scoring).toEqual({ scorers: [] })
    expect(Hash.agent(spec)).toBe(Hash.sha256(withoutScoring))
    expect(Hash.agent(agentSpec({ prompt: "Changed." }))).not.toBe(Hash.agent(spec))
    expect(
      Hash.agent(
        agentSpec({
          scoring: {
            scorers: [{ id: "valid", check: { type: "output_valid" }, sample: { rate: 1 } }],
          },
        }),
      ),
    ).not.toBe(Hash.agent(spec))
  })

  test("a toolbox hashes its spec as written, ignoring an empty composites list", () => {
    const spec = Toolbox.Spec.parse({ name: "orders", prefix: "orders" })
    const { composites, ...withoutComposites } = spec
    expect(composites).toEqual([])
    expect(Hash.toolboxSpec(spec)).toBe(Hash.sha256(withoutComposites))
    expect(Hash.toolboxSpec({ ...spec, composites: [] })).toBe(Hash.toolboxSpec(withoutComposites))
    expect(
      Hash.toolboxSpec(
        Toolbox.Spec.parse({
          ...spec,
          composites: [
            {
              name: "lookup",
              description: "Look up one order.",
              steps: [{ id: "get", operation: "get_order" }],
            },
          ],
        }),
      ),
    ).not.toBe(Hash.toolboxSpec(spec))
  })
})

describe("version diffs", () => {
  test("identical versions have no differences", () => {
    const prompt = promptItem().spec
    expect(Revision.diffItem("prompt", prompt, prompt)).toEqual({ fields: [], files: [] })
    const skill = skillItem()
    expect(
      Revision.diffItem(
        "skill",
        { description: skill.description, body: skill.spec.body, files: skill.spec.files },
        { description: skill.description, body: skill.spec.body, files: skill.spec.files },
      ),
    ).toEqual({ fields: [], files: [] })
    expect(Revision.diffAgent(agentSpec(), agentSpec())).toEqual({ fields: [], files: [] })
  })

  test("a prompt diff reports its changed body leaf", () => {
    expect(Revision.diffItem("prompt", { body: "Old" }, { body: "New" })).toEqual({
      fields: [{ path: "body", before: "Old", after: "New" }],
      files: [],
    })
  })

  test("a policy diff reports nested rules and list entries", () => {
    const diff = Revision.diffItem(
      "policy",
      { rules: { "*": "ask", write: "ask" }, noRemember: [] },
      { rules: { "*": "allow", write: { "report.md": "deny" } }, noRemember: ["pay"] },
    )
    expect(diff.files).toEqual([])
    expect(diff.fields).toEqual([
      { path: "noRemember", before: [], after: undefined },
      { path: "noRemember[0]", before: undefined, after: "pay" },
      { path: "rules.*", before: "ask", after: "allow" },
      { path: "rules.write", before: "ask", after: undefined },
      { path: "rules.write.report.md", before: undefined, after: "deny" },
    ])
  })

  test("a skill diff reports body and description fields plus files by name and hash", () => {
    const changed = skillFile(1, { chars: 500, size: 900 })
    const removed = skillFile(2, { name: "b.pdf" })
    const added = skillFile(3, { name: "c.pdf" })
    const diff = Revision.diffItem(
      "skill",
      { description: "Old", body: "Read this.", files: [skillFile(1), removed] },
      { description: "New", body: "Read all.", files: [changed, added] },
    )
    expect(diff.fields).toEqual([
      { path: "body", before: "Read this.", after: "Read all." },
      { path: "description", before: "Old", after: "New" },
    ])
    expect(diff.fields.some((field) => field.path.startsWith("files"))).toBe(false)
    expect(diff.files).toEqual([
      { name: "b.pdf", before: Hash.file(removed), after: null },
      { name: "c.pdf", before: null, after: Hash.file(added) },
      { name: "file-1.pdf", before: Hash.file(skillFile(1)), after: Hash.file(changed) },
    ])
  })

  test("an agent diff reports leaf field changes and no files", () => {
    const before = agentSpec({ prompts: [promptID], permission: { rules: { "*": "ask" } } })
    const after = agentSpec({
      prompts: [promptID, "prm_00000000-0000-7000-8000-000000000002"],
      permission: { rules: { "*": "allow" } },
      model: "gpt",
    })
    const diff = Revision.diffAgent(before, after)
    expect(diff.files).toEqual([])
    expect(diff.fields).toEqual([
      { path: "model", before: undefined, after: "gpt" },
      { path: "permission.rules.*", before: "ask", after: "allow" },
      { path: "prompts[1]", before: undefined, after: "prm_00000000-0000-7000-8000-000000000002" },
    ])
  })
})
