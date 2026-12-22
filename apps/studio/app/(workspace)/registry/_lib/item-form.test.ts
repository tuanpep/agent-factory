import { Registry } from "@xone/contracts/registry";
import { expect, it, vi } from "vitest";

import {
  checkSkillFile,
  DEFAULT_ITEM_FORM_MESSAGES,
  downloadSkillFile,
  emptyDraft,
  formatFileSize,
  isAcceptedSkillFileName,
  MAX_SKILL_FILE_BYTES,
  patchCommonFields,
  saveDownload,
  SKILL_FILE_ACCEPT,
  toDraft,
  toInput,
  uploadSkillFile,
  viewSkillFileText,
} from "./item-form";

const STAMP = "2026-01-01T00:00:00.000Z";
const POLICY_ID = "pol_00000000-0000-7000-8000-000000000001";
const SKILL_ID = "skl_00000000-0000-7000-8000-000000000002";
const PROMPT_ID = "prm_00000000-0000-7000-8000-000000000004";
const FILE_ID = "fil_00000000-0000-7000-8000-000000000005";

function policyItem() {
  return Registry.Item.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "safety",
    description: "Safety rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: {
      rules: {
        write_file: { "*.md": "allow", "*.env": "deny" },
        read_file: "ask",
      },
      noRemember: ["spend_money"],
    },
  });
}

it("creates defaults for every kind", () => {
  expect(emptyDraft("policy")).toEqual({
    kind: "policy",
    name: "",
    description: "",
    category: "common",
    rules: [],
    noRemember: [],
  });
  expect(emptyDraft("skill")).toMatchObject({
    kind: "skill",
    category: "common",
    body: "",
  });
  expect(emptyDraft("prompt")).toMatchObject({
    kind: "prompt",
    category: "common",
    body: "",
  });
});

it("round-trips stored policy, skill and prompt items without changing them", () => {
  const items = [
    policyItem(),
    Registry.Item.parse({
      id: SKILL_ID,
      kind: "skill",
      name: "travel-policy",
      description: "When to check fares",
      category: "travel",
      createdAt: STAMP,
      updatedAt: STAMP,
      spec: { body: "Check the policy.", files: [] },
    }),
    Registry.Item.parse({
      id: PROMPT_ID,
      kind: "prompt",
      name: "voice",
      description: "",
      category: "common",
      createdAt: STAMP,
      updatedAt: STAMP,
      spec: { body: "Be brief." },
    }),
  ];
  for (const item of items) {
    const draft = toDraft(item);
    const found = toInput(draft);
    expect(found).toHaveProperty("input");
    if ("input" in found) {
      expect(found.input).toEqual({
        kind: item.kind,
        name: item.name,
        description: item.description,
        category: item.category,
        spec: item.kind === "skill" ? { body: item.spec.body } : item.spec,
      });
    }
  }
  expect(toDraft(policyItem())).toMatchObject({
    rules: [
      { tool: "write_file", pattern: "*.md", action: "allow" },
      { tool: "write_file", pattern: "*.env", action: "deny" },
      { tool: "read_file", pattern: "", action: "ask" },
    ],
    noRemember: ["spend_money"],
  });
});

it("validates policy rules, defaults, tags and reports rule issues with custom messages", () => {
  const missingTool = toInput(
    {
      kind: "policy",
      name: "safety",
      description: "",
      category: "",
      rules: [{ tool: " ", pattern: "", action: "ask" }],
      noRemember: ["  spend_money ", "", "  "],
    },
    {
      rules: { tool: "custom tool", duplicate: "custom duplicate" },
      guardrail: DEFAULT_ITEM_FORM_MESSAGES.guardrail,
    },
  );
  expect(missingTool).toEqual({ issues: { "spec.rules": "custom tool" } });

  const duplicate = toInput({
    kind: "policy",
    name: "safety",
    description: "",
    category: "common",
    rules: [
      { tool: "write_file", pattern: "*.md", action: "allow" },
      { tool: "write_file", pattern: "*.md", action: "deny" },
    ],
    noRemember: [],
  });
  expect(duplicate).toEqual({
    issues: {
      "spec.rules": DEFAULT_ITEM_FORM_MESSAGES.rules.duplicate,
    },
  });

  const valid = toInput({
    kind: "policy",
    name: "  safety  ",
    description: "Rules",
    category: "",
    rules: [
      { tool: "write_file", pattern: "*.md", action: "allow" },
      { tool: "write_file", pattern: "", action: "deny" },
    ],
    noRemember: ["  spend_money ", ""],
  });
  expect(valid).toHaveProperty("input");
  if ("input" in valid) {
    expect(valid.input).toMatchObject({
      kind: "policy",
      name: "safety",
      category: "common",
      spec: {
        rules: { write_file: { "*.md": "allow", "*": "deny" } },
        noRemember: ["spend_money"],
      },
    });
  }
});

it("validates prompt and skill fields with schema issue paths", () => {
  const prompt = toInput({
    kind: "prompt",
    name: "voice",
    description: "",
    category: "common",
    body: "",
  });
  expect(prompt).toHaveProperty("issues");
  if ("issues" in prompt) {
    expect(prompt.issues["spec.body"]).toBeDefined();
  }

  const skill = toInput({
    kind: "skill",
    name: "bad name",
    description: "",
    category: "Bad Category",
    body: "Instructions",
  });
  expect(skill).toHaveProperty("issues");
  if ("issues" in skill) {
    expect(skill.issues.name).toBeDefined();
    expect(skill.issues.category).toBeDefined();
  }
});

it("patches common fields and preserves the kind", () => {
  const draft = patchCommonFields(emptyDraft("prompt"), {
    name: "voice",
    category: "travel",
  });
  expect(draft).toMatchObject({
    kind: "prompt",
    name: "voice",
    category: "travel",
  });
});

it("checks skill file type, size, duplicate names and uploads through the port", async () => {
  expect(SKILL_FILE_ACCEPT).toContain(".pdf");
  expect(SKILL_FILE_ACCEPT).toContain(".docx");
  expect(isAcceptedSkillFileName("Policy.PDF")).toBe(true);
  expect(isAcceptedSkillFileName("rules.csv")).toBe(true);
  expect(isAcceptedSkillFileName("notes")).toBe(false);
  expect(isAcceptedSkillFileName("payload.exe")).toBe(false);

  expect(checkSkillFile("a.pdf", 0)).toBe("empty");
  expect(checkSkillFile("a.pdf", MAX_SKILL_FILE_BYTES + 1)).toBe("tooLarge");
  expect(checkSkillFile("a.exe", 10)).toBe("unsupported");
  expect(checkSkillFile("Policy.pdf", 10, ["policy.PDF"])).toBe("duplicate");
  expect(checkSkillFile("policy.pdf", 10, ["other.pdf"])).toBeUndefined();

  const upload = vi.fn().mockResolvedValue({
    id: FILE_ID,
    name: "policy.pdf",
    contentType: "application/pdf",
    size: 10,
    chars: 5,
    uploadedAt: STAMP,
  });
  const blob = new Blob(["hello"]);
  const rejected = await uploadSkillFile({ upload }, SKILL_ID, {
    name: "bad.exe",
    size: 5,
    blob,
  });
  expect(rejected).toEqual({ issue: "unsupported" });
  expect(upload).not.toHaveBeenCalled();

  const saved = await uploadSkillFile(
    { upload },
    SKILL_ID,
    { name: "policy.pdf", size: 5, blob },
    [],
  );
  expect(saved).toHaveProperty("file");
  expect(upload).toHaveBeenCalledWith(SKILL_ID, blob, "policy.pdf");
});

it("loads extracted text and downloads originals through helpers", async () => {
  const fileText = vi.fn().mockResolvedValue({ text: "Extracted content" });
  await expect(
    viewSkillFileText({ fileText }, SKILL_ID, FILE_ID),
  ).resolves.toBe("Extracted content");
  expect(fileText).toHaveBeenCalledWith(SKILL_ID, FILE_ID);

  const blob = new Blob(["original"]);
  const download = vi.fn().mockResolvedValue(blob);
  const save = vi.fn();
  await downloadSkillFile(
    { download },
    SKILL_ID,
    { id: FILE_ID, name: "policy.pdf" },
    save,
  );
  expect(download).toHaveBeenCalledWith(SKILL_ID, FILE_ID);
  expect(save).toHaveBeenCalledWith(blob, "policy.pdf");
});

it("saves a downloaded blob and revokes its object URL after clicking", () => {
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, "click")
    .mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("policy.pdf");
      expect(this.getAttribute("href")).toBe("blob:test");
    });
  const revoked: string[] = [];
  saveDownload(new Blob(["x"]), "policy.pdf", {
    createObjectURL: () => "blob:test",
    revokeObjectURL: (url) => revoked.push(url),
  });
  expect(click).toHaveBeenCalledTimes(1);
  expect(revoked).toEqual(["blob:test"]);
  expect(document.querySelector("a[download]")).toBeNull();
  click.mockRestore();
});

it("formats file sizes", () => {
  expect(formatFileSize(512)).toBe("512 B");
  expect(formatFileSize(1024)).toBe("1 KB");
  expect(formatFileSize(1536)).toBe("1.5 KB");
  expect(formatFileSize(5 * 1024 * 1024)).toBe("5 MB");
});

it("builds classifier and HTTP guardrail drafts and round-trips stored items", () => {
  const providerID = "prv_00000000-0000-7000-8000-000000000001";
  type GuardrailDraft = Extract<
    ReturnType<typeof emptyDraft>,
    { kind: "guardrail" }
  >;
  const base = emptyDraft("guardrail") as GuardrailDraft;
  const classifierFound = toInput({
    ...base,
    name: "judge",
    guardrailType: "classifier",
    classifierProvider: providerID,
    classifierModel: "judge-model",
    rubric: "Reject jailbreaks and denied topics.",
    stages: ["output"],
    onError: "trip",
    reason: "policy failed",
  } as GuardrailDraft);
  expect(classifierFound).toHaveProperty("input");
  if ("input" in classifierFound) {
    expect(classifierFound.input).toMatchObject({
      kind: "guardrail",
      name: "judge",
      spec: {
        type: "classifier",
        provider: providerID,
        model: "judge-model",
        rubric: "Reject jailbreaks and denied topics.",
        stages: ["output"],
        onError: "trip",
        reason: "policy failed",
      },
    });
  }

  const httpFound = toInput({
    ...base,
    name: "prompt-shields",
    guardrailType: "http",
    httpUrl: "https://guard.example.test/check?api-version=1",
    credentialSecret: " GUARDRAIL_TOKEN ",
    credentialHeader: "Ocp-Apim-Subscription-Key",
    credentialPrefix: "",
    requestTemplate: '{"userPrompt": "", "documents": []}',
    requestPointer: "/userPrompt",
    verdictPointer: "/userPromptAnalysis/attackDetected",
    verdictBlock: "[true]",
    verdictReasonPointer: "/userPromptAnalysis/reason",
    stages: ["input", "output"],
    onError: "allow",
  } as GuardrailDraft);
  expect(httpFound).toHaveProperty("input");
  if ("input" in httpFound) {
    expect(httpFound.input).toMatchObject({
      kind: "guardrail",
      name: "prompt-shields",
      spec: {
        type: "http",
        url: "https://guard.example.test/check?api-version=1",
        credential: {
          secret: "GUARDRAIL_TOKEN",
          header: "Ocp-Apim-Subscription-Key",
          prefix: "",
        },
        request: {
          template: { userPrompt: "", documents: [] },
          pointer: "/userPrompt",
        },
        verdict: {
          pointer: "/userPromptAnalysis/attackDetected",
          block: [true],
          reasonPointer: "/userPromptAnalysis/reason",
        },
        stages: ["input", "output"],
        onError: "allow",
      },
    });
  }

  const noCredential = toInput({
    ...base,
    name: "local",
    guardrailType: "http",
    httpUrl: "https://guard.example.test/check",
    credentialSecret: "  ",
    verdictPointer: "/blocked",
    verdictBlock: '["BLOCKED"]',
  } as GuardrailDraft);
  if ("input" in noCredential && noCredential.input.kind === "guardrail") {
    expect("credential" in noCredential.input.spec).toBe(false);
  } else {
    throw new Error("Expected an HTTP guardrail input");
  }

  for (const item of [
    Registry.Item.parse({
      id: "grd_00000000-0000-7000-8000-000000000011",
      kind: "guardrail",
      name: "judge",
      description: "",
      category: "common",
      createdAt: STAMP,
      updatedAt: STAMP,
      spec: {
        type: "classifier",
        provider: providerID,
        model: "judge-model",
        rubric: "Reject x.",
        stages: ["output"],
        onError: "block",
      },
    }),
    Registry.Item.parse({
      id: "grd_00000000-0000-7000-8000-000000000012",
      kind: "guardrail",
      name: "shield",
      description: "",
      category: "common",
      createdAt: STAMP,
      updatedAt: STAMP,
      spec: {
        type: "http",
        url: "https://guard.example.test/check",
        credential: {
          secret: "GUARDRAIL_TOKEN",
          header: "Authorization",
          prefix: "Bearer ",
        },
        request: { template: { content: "" }, pointer: "/content" },
        verdict: { pointer: "/blocked", block: [true] },
        stages: ["input", "output"],
        onError: "allow",
      },
    }),
  ]) {
    const draft = toDraft(item);
    const found = toInput(draft);
    expect(found).toHaveProperty("input");
    if ("input" in found) {
      expect(found.input).toEqual({
        kind: item.kind,
        name: item.name,
        description: item.description,
        category: item.category,
        spec: item.kind === "guardrail" ? item.spec : undefined,
      });
    }
  }
});

it("reports invalid classifier and HTTP guardrail fields", () => {
  type GuardrailDraft = Extract<
    ReturnType<typeof emptyDraft>,
    { kind: "guardrail" }
  >;
  const base = emptyDraft("guardrail") as GuardrailDraft;
  const messages = {
    ...DEFAULT_ITEM_FORM_MESSAGES,
    guardrail: {
      schema: "schema message",
      template: "template message",
      blockValues: "block message",
    },
  };
  const missingProvider = toInput(
    {
      ...base,
      name: "judge",
      guardrailType: "classifier",
      classifierProvider: "",
      rubric: "Reject x",
    },
    messages,
  );
  expect(missingProvider).toHaveProperty("issues");
  if ("issues" in missingProvider) {
    expect(missingProvider.issues["spec.provider"]).toBeDefined();
  }

  const badTemplate = toInput(
    {
      ...base,
      name: "shield",
      guardrailType: "http",
      httpUrl: "https://guard.example.test/check",
      requestTemplate: "not json",
      verdictPointer: "/blocked",
    },
    messages,
  );
  expect(badTemplate).toEqual({
    issues: { "spec.request.template": "template message" },
  });

  const arrayTemplate = toInput(
    {
      ...base,
      name: "shield",
      guardrailType: "http",
      httpUrl: "https://guard.example.test/check",
      requestTemplate: "[]",
      verdictPointer: "/blocked",
    },
    messages,
  );
  expect(arrayTemplate).toEqual({
    issues: { "spec.request.template": "template message" },
  });

  const badBlock = toInput(
    {
      ...base,
      name: "shield",
      guardrailType: "http",
      httpUrl: "https://guard.example.test/check",
      requestTemplate: '{"content":""}',
      verdictPointer: "/blocked",
      verdictBlock: "not json",
    },
    messages,
  );
  expect(badBlock).toEqual({
    issues: { "spec.verdict.block": "block message" },
  });

  const nonArrayBlock = toInput(
    {
      ...base,
      name: "shield",
      guardrailType: "http",
      httpUrl: "https://guard.example.test/check",
      requestTemplate: '{"content":""}',
      verdictPointer: "/blocked",
      verdictBlock: "{}",
    },
    messages,
  );
  expect(nonArrayBlock).toEqual({
    issues: { "spec.verdict.block": "block message" },
  });

  const badUrl = toInput({
    ...base,
    name: "shield",
    guardrailType: "http",
    httpUrl: "ftp://guard.example.test/check",
    verdictPointer: "/blocked",
  });
  expect(badUrl).toHaveProperty("issues");
  if ("issues" in badUrl) expect(badUrl.issues["spec.url"]).toBeDefined();
});
