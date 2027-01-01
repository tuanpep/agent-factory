import { expect, it } from "vitest";

import {
  fieldErrorsFromMessage,
  filenameFromDisposition,
  inferManifestKind,
  manifestFileName,
  parseRegistryManifest,
  readSkillZip,
} from "./manifest";

const POLICY_YAML = `apiVersion: xone.dev/policy/v1
name: spend-approval
description: "Ask before spending money."
category: finance
version: 3
xone-id: pol_01900000-0000-7000-8000-000000000003
rules:
  payment_*:
    "*": ask
    receipt*.md: allow
  read_file: allow
noRemember:
  - payment_create
`;

const PROMPT_MARKDOWN = `---
name: voice
description: Voice rules
metadata:
  version: "3"
  category: support
  xone-id: prm_01900000-0000-7000-8000-000000000004
---
Be brief.
Second line.`;

const SKILL_MARKDOWN = `---
name: leave-policy
description: Answers leave questions.
metadata:
  category: hr
---
# Leave policy
Ask HR.`;

function storedZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, 0, true);
    localView.setUint32(18, entry.data.length, true);
    localView.setUint32(22, entry.data.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, entry.data);

    const directory = new Uint8Array(46 + name.length);
    const directoryView = new DataView(directory.buffer);
    directoryView.setUint32(0, 0x02014b50, true);
    directoryView.setUint16(4, 20, true);
    directoryView.setUint16(6, 20, true);
    directoryView.setUint16(10, 0, true);
    directoryView.setUint32(20, entry.data.length, true);
    directoryView.setUint32(24, entry.data.length, true);
    directoryView.setUint16(28, name.length, true);
    directoryView.setUint32(42, offset, true);
    directory.set(name, 46);
    central.push(directory);
    offset += local.length + entry.data.length;
  }
  const centralSize = central.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let cursor = 0;
  for (const chunk of [...chunks, ...central, end]) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  return out;
}

it("parses a policy YAML manifest with nested rules, quoted keys and sequences", () => {
  const parsed = parseRegistryManifest("policy", POLICY_YAML);
  expect(parsed).toEqual({
    ok: true,
    input: {
      kind: "policy",
      manifest: {
        apiVersion: "xone.dev/policy/v1",
        name: "spend-approval",
        description: "Ask before spending money.",
        category: "finance",
        version: 3,
        "xone-id": "pol_01900000-0000-7000-8000-000000000003",
        rules: {
          "payment_*": { "*": "ask", "receipt*.md": "allow" },
          read_file: "allow",
        },
        noRemember: ["payment_create"],
      },
    },
  });
});

it("parses policy JSON manifests and reports invalid JSON syntax", () => {
  const parsed = parseRegistryManifest(
    "policy",
    JSON.stringify({
      apiVersion: "xone.dev/policy/v1",
      name: "rules",
      category: "travel",
      rules: { read_file: "allow" },
    }),
  );
  expect(parsed.ok && parsed.input.kind === "policy").toBe(true);
  if (parsed.ok && parsed.input.kind === "policy") {
    expect(parsed.input.manifest.noRemember).toEqual([]);
    expect(parsed.input.manifest.category).toBe("travel");
  }
  expect(parseRegistryManifest("policy", "{")).toEqual({
    ok: false,
    error: "invalidJson",
  });
});

it("parses prompt Markdown frontmatter and preserves the body", () => {
  const parsed = parseRegistryManifest("prompt", PROMPT_MARKDOWN);
  expect(parsed).toEqual({
    ok: true,
    input: {
      kind: "prompt",
      manifest: {
        name: "voice",
        description: "Voice rules",
        metadata: {
          version: "3",
          category: "support",
          "xone-id": "prm_01900000-0000-7000-8000-000000000004",
        },
        body: "Be brief.\nSecond line.",
      },
    },
  });
});

it("parses skill Markdown and attaches the files extracted from a zip", () => {
  const parsed = parseRegistryManifest("skill", SKILL_MARKDOWN, [
    { name: "handbook.pdf", content: "JVBERi0=" },
  ]);
  expect(parsed.ok).toBe(true);
  if (parsed.ok && parsed.input.kind === "skill") {
    expect(parsed.input.manifest).toEqual({
      name: "leave-policy",
      description: "Answers leave questions.",
      metadata: { category: "hr" },
      body: "# Leave policy\nAsk HR.",
      files: [{ name: "handbook.pdf", content: "JVBERi0=" }],
    });
  }
});

it("reports parse and schema errors with manifest paths", () => {
  expect(parseRegistryManifest("policy", "  ")).toEqual({
    ok: false,
    error: "empty",
  });
  expect(parseRegistryManifest("prompt", "not frontmatter")).toEqual({
    ok: false,
    error: "missingFrontmatter",
  });
  expect(parseRegistryManifest("policy", "rules: [unclosed")).toEqual({
    ok: false,
    error: "invalidYaml",
  });
  const invalid = parseRegistryManifest(
    "policy",
    `apiVersion: wrong\nname: "Bad Name"\ncategory: Bad Category\nrules: {}\n`,
  );
  expect(invalid.ok).toBe(false);
  if (!invalid.ok && "issues" in invalid) {
    expect(Object.keys(invalid.issues)).toEqual(
      expect.arrayContaining(["apiVersion", "name", "category"]),
    );
  }
  const root = parseRegistryManifest("policy", "[]");
  expect(root.ok).toBe(false);
  if (!root.ok && "issues" in root) {
    expect(root.issues.manifest).toBeDefined();
  }
});

it("reads SKILL.md and sibling files from a stored zip archive", async () => {
  const encoder = new TextEncoder();
  const bytes = storedZip([
    { name: "leave-policy/SKILL.md", data: encoder.encode(SKILL_MARKDOWN) },
    { name: "leave-policy/handbook.txt", data: encoder.encode("Hello") },
  ]);
  const archive = await readSkillZip(bytes);
  expect(archive).toEqual({
    ok: true,
    markdown: SKILL_MARKDOWN,
    files: [{ name: "handbook.txt", content: "SGVsbG8=" }],
  });
});

it("keeps nested files relative to SKILL.md and leaves out files beside its folder", async () => {
  const encoder = new TextEncoder();
  const data = encoder.encode("Hello");
  const archive = await readSkillZip(
    storedZip([
      { name: "leave-policy/SKILL.md", data: encoder.encode(SKILL_MARKDOWN) },
      { name: "leave-policy/references/guide.md", data },
      { name: "leave-policy/scripts/a/run.py", data },
      { name: "leave-policy/sub/SKILL.md", data },
      { name: "outside.txt", data },
      { name: "leave-policy-other/notes.txt", data },
    ]),
  );
  if (!archive.ok) throw new Error(archive.error);
  expect(archive.files.map((file) => file.name)).toEqual([
    "references/guide.md",
    "scripts/a/run.py",
    "sub/SKILL.md",
  ]);
});

it("refuses invalid zips and archives without SKILL.md", async () => {
  expect(await readSkillZip(new Uint8Array([1, 2, 3]))).toEqual({
    ok: false,
    error: "invalidZip",
  });
  const encoder = new TextEncoder();
  const bytes = storedZip([
    { name: "notes.txt", data: encoder.encode("No skill") },
  ]);
  expect(await readSkillZip(bytes)).toEqual({
    ok: false,
    error: "missingSkillFile",
  });
});

it("recovers flattened server field errors and attachment names", () => {
  expect(
    fieldErrorsFromMessage(
      "name: A prompt named 'voice' already exists; metadata.category: Use lowercase letters",
    ),
  ).toEqual([
    { path: ["name"], message: "A prompt named 'voice' already exists" },
    { path: ["metadata", "category"], message: "Use lowercase letters" },
  ]);
  expect(
    filenameFromDisposition('attachment; filename="voice.md"', "fallback.md"),
  ).toBe("voice.md");
  expect(filenameFromDisposition(null, "fallback.md")).toBe("fallback.md");
});

it("infers kinds, file names and labels manifest paths", () => {
  expect(inferManifestKind("travel.zip")).toBe("skill");
  expect(inferManifestKind("SKILL.md")).toBe("skill");
  expect(inferManifestKind("voice.md")).toBe("prompt");
  expect(inferManifestKind("rules.yaml")).toBe("policy");
  expect(manifestFileName("leave", "skill")).toBe("leave.zip");
  expect(manifestFileName("voice", "prompt")).toBe("voice.md");
  expect(manifestFileName("rules", "policy")).toBe("rules.yaml");
});
