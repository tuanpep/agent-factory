import { AgentSpec } from "@xone/contracts/agent-spec";
import { expect, it } from "vitest";

import { fieldLabel } from "@/app/_lib/issues";
import {
  agentPathLabels,
  DEFAULT_RULE_MESSAGES,
  emptyDraft,
  moveItem,
  subagentAgentID,
  subagentLabel,
  subagentMode,
  subagentRef,
  subagentVersion,
  toDraft,
  toInput,
} from "./agent-form";

const AGENT_ID = "agt_00000000-0000-7000-8000-000000000001";
const SUBAGENT_ID = "agt_00000000-0000-7000-8000-000000000002";
const TOOLBOX_ID = "tbx_00000000-0000-7000-8000-000000000001";
const TOOLBOX_ID_2 = "tbx_00000000-0000-7000-8000-000000000002";
const MCP_ID = "mcp_00000000-0000-7000-8000-000000000001";
const MCP_ID_2 = "mcp_00000000-0000-7000-8000-000000000002";
const PROMPT_ID = "prm_00000000-0000-7000-8000-000000000001";
const POLICY_ID = "pol_00000000-0000-7000-8000-000000000001";
const SKILL_ID = "skl_00000000-0000-7000-8000-000000000001";
const PROVIDER_ID = "prv_00000000-0000-7000-8000-000000000001";

it("saves an untouched stored agent unchanged, including ordered references and tools", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "weather",
    description: "Forecasts.",
    category: "travel",
    mode: "all",
    prompt: "Forecasts.",
    prompts: [PROMPT_ID, PROMPT_ID],
    skills: [SKILL_ID],
    subagents: [SUBAGENT_ID],
    policies: [POLICY_ID],
    provider: PROVIDER_ID,
    model: "gpt-4.1-mini",
    tools: [
      {
        toolbox: TOOLBOX_ID,
        version: 2,
        tools: ["get_order"],
        discover: true,
      },
      {
        toolbox: TOOLBOX_ID_2,
        version: 1,
        tools: ["get_customer"],
      },
    ],
    permission: { "*": "allow", write_file: { "*": "ask" } },
    limits: {
      maxSteps: 5,
      maxDelegations: 3,
      budget: { maxTokens: 1000, maxCost: 2.5 },
    },
  });
  const { id: _, ...input } = spec;
  expect(toDraft(spec).prompts).toEqual([PROMPT_ID, PROMPT_ID]);
  expect(toDraft(spec).policies).toEqual([POLICY_ID]);
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("round-trips the OpenUI answers switch", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "forms",
    openui: true,
  });
  const { id: _, ...input } = spec;
  expect(toDraft(spec).openui).toBe(true);
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("round-trips the task list switch and omits it when off", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "planner",
    taskList: true,
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
  const off = toInput({ ...toDraft(spec), taskList: undefined });
  expect("input" in off && off.input.taskList).toBeUndefined();
});

it("round-trips per-scheme auth modes including the shared fallback form", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "authed",
    tools: [
      {
        toolbox: TOOLBOX_ID,
        version: 2,
        auth: {
          orders_key: "shared",
          orders_oauth: "per-user",
          orders_client: { mode: "per-user", allowShared: true },
        },
      },
    ],
  });
  const draft = toDraft(spec);
  expect(draft.tools[0]?.auth).toEqual({
    orders_key: "shared",
    orders_oauth: "per-user",
    orders_client: "per-user-shared",
  });
  const { id: _, ...input } = spec;
  expect(toInput(draft)).toEqual({ input });
});

it("round-trips fallback models and reports an incomplete row", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "fallback",
    provider: PROVIDER_ID,
    model: "primary",
    fallbacks: [{ provider: PROVIDER_ID, model: "backup" }],
  });
  expect(toDraft(spec).fallbacks).toEqual([
    { provider: PROVIDER_ID, model: "backup" },
  ]);
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
  const incomplete = toInput({
    ...emptyDraft(),
    name: "a",
    fallbacks: [{ provider: PROVIDER_ID }],
  });
  expect(
    "issues" in incomplete && incomplete.issues["fallbacks.0.model"],
  ).toBeTruthy();
});

it("fills in the default category and leaves unset limits out", () => {
  const result = toInput({ ...emptyDraft(), name: "a", category: "" });
  expect(result).toMatchObject({
    input: { category: "common", limits: {} },
  });
  if ("input" in result) {
    expect(result.input).not.toHaveProperty("provider");
    expect(result.input).not.toHaveProperty("model");
  }
});

it("maps tool refs, keeps discover only when on and omits empty tool lists", () => {
  const result = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [
      {
        source: "toolbox",
        ref: TOOLBOX_ID,
        version: 2,
        tools: ["get_order"],
        discover: true,
      },
      {
        source: "toolbox",
        ref: TOOLBOX_ID_2,
        version: 1,
        discover: false,
        tools: [],
      },
    ],
  });
  expect(result).toHaveProperty("input");
  if ("input" in result) {
    expect(result.input.tools).toEqual([
      {
        toolbox: TOOLBOX_ID,
        version: 2,
        tools: ["get_order"],
        discover: true,
      },
      { toolbox: TOOLBOX_ID_2, version: 1 },
    ]);
  }

  const legacyMcp = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [
      { source: "mcp", ref: MCP_ID, tools: [] },
      { source: "mcp", ref: MCP_ID_2, tools: ["read_file"] },
    ],
  });
  expect(legacyMcp).toHaveProperty("issues");
  if ("issues" in legacyMcp) {
    expect(legacyMcp.issues["tools.0"]).toContain("MCP refs are read-only");
    expect(legacyMcp.issues["tools.1"]).toContain("MCP refs are read-only");
  }

  const missingVersion = toInput({
    ...emptyDraft(),
    name: "a",
    tools: [{ source: "toolbox", ref: TOOLBOX_ID, tools: [] }],
  });
  expect(missingVersion).toHaveProperty("issues");
  if ("issues" in missingVersion) {
    expect(missingVersion.issues["tools.0.version"]).toBeDefined();
  }
});

it("validates limits with empty strings as unset", () => {
  const unset = toInput({ ...emptyDraft(), name: "a" });
  if ("input" in unset) expect(unset.input.limits).toEqual({});

  const set = toInput({
    ...emptyDraft(),
    name: "a",
    maxSteps: "12",
    maxTokens: 2048,
  });
  if ("input" in set) {
    expect(set.input.limits).toEqual({
      maxSteps: 12,
      budget: { maxTokens: 2048 },
    });
  }

  const cost = toInput({
    ...emptyDraft(),
    name: "a",
    maxCost: "1.5",
  });
  if ("input" in cost) {
    expect(cost.input.limits).toEqual({ budget: { maxCost: 1.5 } });
  }

  const invalid = toInput({
    ...emptyDraft(),
    name: "a",
    maxSteps: "abc",
    maxTokens: "0",
    maxCost: "-1",
  });
  expect(invalid).toHaveProperty("issues");
  if ("issues" in invalid) {
    expect(invalid.issues["limits.maxSteps"]).toBeDefined();
    expect(invalid.issues["limits.budget.maxTokens"]).toBeDefined();
    expect(invalid.issues["limits.budget.maxCost"]).toBeDefined();
  }
});

it("keeps ordered rules, reports rule issues and preserves rule row order", () => {
  const result = toInput({
    ...emptyDraft(),
    name: "a",
    rules: [
      { tool: "write_file", pattern: "a.md", action: "allow" },
      { tool: "write_file", pattern: "b.md", action: "ask" },
      { tool: "read_file", pattern: "", action: "deny" },
    ],
  });
  expect(result).toHaveProperty("input");
  if ("input" in result) {
    expect(result.input.permission).toEqual({
      write_file: { "a.md": "allow", "b.md": "ask" },
      read_file: "deny",
    });
    expect(Object.keys(result.input.permission.write_file as object)).toEqual([
      "a.md",
      "b.md",
    ]);
  }

  const missingTool = toInput(
    {
      ...emptyDraft(),
      name: "a",
      rules: [{ tool: " ", pattern: "", action: "ask" }],
    },
    { tool: "custom tool", duplicate: "custom duplicate" },
  );
  expect(missingTool).toEqual({ issues: { permission: "custom tool" } });

  const duplicate = toInput({
    ...emptyDraft(),
    name: "a",
    rules: [
      { tool: "a", pattern: "", action: "ask" },
      { tool: "a", pattern: "*", action: "deny" },
    ],
  });
  expect(duplicate).toEqual({
    issues: { permission: DEFAULT_RULE_MESSAGES.duplicate },
  });
});

it("reports a bad name and category", () => {
  expect(toInput({ ...emptyDraft(), name: "bad/name" })).toHaveProperty(
    "issues.name",
  );
  expect(
    toInput({ ...emptyDraft(), name: "ok", category: "Bad Cat" }),
  ).toHaveProperty("issues.category");
});

it("builds and round-trips declared input fields, accepted files and preserved output files", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: {
      input: {
        schema: {
          type: "object",
          properties: {
            from: { type: "string", format: "date", description: "Start" },
            region: { type: "string", enum: ["EU", "US"] },
            limit: { type: "integer" },
            dryRun: { type: "boolean" },
          },
          required: ["from"],
          additionalProperties: false,
        },
        files: {
          accept: ["text/csv", ".pdf"],
          min: 1,
          max: 2,
          description: "Sources",
        },
      },
      output: { files: [{ name: "report.csv", required: true }] },
    },
  });
  const draft = toDraft(spec);
  expect(draft.inputFields).toEqual([
    {
      name: "from",
      type: "date",
      required: true,
      description: "Start",
      enumValues: "",
      sourceName: "from",
    },
    {
      name: "region",
      type: "enum",
      required: false,
      description: "",
      enumValues: "EU, US",
      sourceName: "region",
    },
    {
      name: "limit",
      type: "integer",
      required: false,
      description: "",
      enumValues: "",
      sourceName: "limit",
    },
    {
      name: "dryRun",
      type: "boolean",
      required: false,
      description: "",
      enumValues: "",
      sourceName: "dryRun",
    },
  ]);
  expect(draft.inputFiles).toEqual({
    accept: "text/csv, .pdf",
    min: 1,
    max: 2,
    description: "Sources",
  });
  const { id: _, ...input } = spec;
  expect(toInput(draft)).toEqual({ input });

  expect(
    toInput({
      ...emptyDraft(),
      name: "a",
      inputFields: [
        {
          name: "",
          type: "string",
          required: false,
          description: "",
          enumValues: "",
        },
        {
          name: "x",
          type: "enum",
          required: false,
          description: "",
          enumValues: "",
        },
      ],
    }),
  ).toMatchObject({
    issues: {
      "inputFields.0.name": expect.any(String),
      "inputFields.1.enumValues": expect.any(String),
    },
  });
});

it("round-trips a complex input schema without dropping unsupported fields or constraints", () => {
  const schema = {
    title: "Order input",
    description: "What the run takes in.",
    type: "object",
    $defs: { currency: { type: "string" } },
    properties: {
      orderId: {
        type: "string",
        title: "Order",
        description: "Order id",
        minLength: 3,
        pattern: "^[a-z]+$",
        default: "abc",
      },
      email: { type: "string", format: "email" },
      priority: { type: "integer", enum: [1, 2, 3], default: 1 },
      maybe: { type: ["string", "null"], description: "Nullable" },
      tags: {
        type: "array",
        items: { type: "string", enum: ["a", "b"] },
        minItems: 1,
      },
      metadata: {
        type: "object",
        properties: { note: { type: "string" } },
        additionalProperties: true,
      },
      raw: { description: "No type" },
    },
    required: ["orderId", "tags"],
    additionalProperties: true,
  };
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: { input: { schema } },
  });
  const draft = toDraft(spec);
  expect(draft.inputFields.map((field) => field.name)).toEqual([
    "orderId",
    "email",
    "priority",
    "maybe",
  ]);
  const { id: _, ...input } = spec;
  const roundTripped = toInput(draft);
  expect(roundTripped).toEqual({ input });
  if ("input" in roundTripped)
    expect(roundTripped.input.io?.input?.schema).toEqual(schema);

  const edited = toInput({
    ...draft,
    inputFields: draft.inputFields.map((field) =>
      field.name === "orderId"
        ? { ...field, description: "Renamed description" }
        : field,
    ),
  });
  expect(edited).toHaveProperty("input");
  if ("input" in edited) {
    expect(edited.input.io?.input?.schema).toEqual({
      ...schema,
      properties: {
        ...schema.properties,
        orderId: {
          ...schema.properties.orderId,
          description: "Renamed description",
        },
      },
    });
  }

  const removed = toInput({
    ...draft,
    inputFields: draft.inputFields.filter((field) => field.name !== "email"),
  });
  if ("input" in removed) {
    const { email: _, ...propertiesWithoutEmail } = schema.properties;
    expect(removed.input.io?.input?.schema).toEqual({
      ...schema,
      properties: propertiesWithoutEmail,
    });
  } else {
    throw new Error("expected a valid edited input");
  }
});

it("preserves a nullable field when an unrelated attribute changes", () => {
  const schema = {
    type: "object",
    properties: {
      maybe: {
        type: ["string", "null"],
        description: "Nullable",
        title: "Maybe",
      },
      level: { type: ["integer", "null"], enum: [1, 2] },
    },
    required: ["maybe"],
  };
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: { input: { schema } },
  });
  const draft = toDraft(spec);
  const withoutRequired = toInput({
    ...draft,
    inputFields: draft.inputFields.map((field) =>
      field.name === "maybe" ? { ...field, required: false } : field,
    ),
  });
  expect(withoutRequired).toHaveProperty("input");
  if ("input" in withoutRequired) {
    expect(withoutRequired.input.io?.input?.schema).toEqual({
      type: "object",
      properties: schema.properties,
    });
  }

  const editedDescription = toInput({
    ...draft,
    inputFields: draft.inputFields.map((field) =>
      field.name === "maybe"
        ? { ...field, description: "Still nullable" }
        : field,
    ),
  });
  expect(editedDescription).toHaveProperty("input");
  if ("input" in editedDescription) {
    expect(editedDescription.input.io?.input?.schema).toEqual({
      ...schema,
      properties: {
        ...schema.properties,
        maybe: {
          ...schema.properties.maybe,
          description: "Still nullable",
        },
      },
    });
  }

  const editedEnum = toInput({
    ...draft,
    inputFields: draft.inputFields.map((field) =>
      field.name === "level" ? { ...field, enumValues: "1, 3" } : field,
    ),
  });
  expect(editedEnum).toHaveProperty("input");
  if ("input" in editedEnum) {
    expect(editedEnum.input.io?.input?.schema).toEqual({
      ...schema,
      properties: {
        ...schema.properties,
        level: { type: ["integer", "null"], enum: [1, 3] },
      },
    });
  }
});

it("keeps boolean-subschema properties verbatim", () => {
  const schema = {
    type: "object",
    properties: {
      allow: true,
      deny: false,
      name: { type: "string" },
    },
    required: ["name"],
  };
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: { input: { schema } },
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("keeps a schema made only of boolean-subschema properties", () => {
  const schema = {
    type: "object",
    properties: { allow: true, deny: false },
  };
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: { input: { schema } },
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("keeps an input schema that omits additionalProperties unchanged", () => {
  const schema = {
    type: "object",
    properties: { name: { type: "string", title: "Name" } },
    required: ["name"],
  };
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: { input: { schema } },
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });
});

it("rejects a new input field whose name is used by a preserved schema field", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "analyst",
    io: {
      input: {
        schema: {
          type: "object",
          properties: {
            tags: { type: "array", items: { type: "string" } },
          },
        },
      },
    },
  });
  const draft = toDraft(spec);
  const result = toInput({
    ...draft,
    inputFields: [
      ...draft.inputFields,
      {
        name: "tags",
        type: "string",
        required: false,
        description: "",
        enumValues: "",
      },
    ],
  });
  expect(result).toMatchObject({
    issues: {
      [`inputFields.${draft.inputFields.length}.name`]: expect.any(String),
    },
  });
});

it("round-trips a selected provider and model and clears them when unset", () => {
  const spec = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "provider-agent",
    provider: PROVIDER_ID,
    model: "gpt-4.1-mini",
  });
  const { id: _, ...input } = spec;
  expect(toInput(toDraft(spec))).toEqual({ input });

  const cleared = toInput({
    ...toDraft(spec),
    provider: "",
    model: undefined,
  });
  if ("input" in cleared) {
    expect(cleared.input).not.toHaveProperty("provider");
    expect(cleared.input).not.toHaveProperty("model");
  }
});

it("reads and writes subagent refs that follow a label or pin a version", () => {
  expect(subagentAgentID(SUBAGENT_ID)).toBe(SUBAGENT_ID);
  expect(subagentMode(SUBAGENT_ID)).toBe("label");
  expect(subagentLabel(SUBAGENT_ID)).toBe("production");
  expect(subagentVersion(SUBAGENT_ID)).toBeUndefined();
  expect(subagentRef(SUBAGENT_ID, "label", "production")).toBe(SUBAGENT_ID);

  const staged = { agent: SUBAGENT_ID, label: "staging" } as const;
  expect(subagentMode(staged)).toBe("label");
  expect(subagentLabel(staged)).toBe("staging");
  expect(subagentRef(SUBAGENT_ID, "label", "staging")).toEqual(staged);

  const pinned = { agent: SUBAGENT_ID, version: 3 } as const;
  expect(subagentMode(pinned)).toBe("version");
  expect(subagentVersion(pinned)).toBe(3);
  expect(subagentLabel(pinned)).toBe("production");
  expect(subagentRef(SUBAGENT_ID, "version", "3")).toEqual(pinned);
});

it("reorders ordered items without mutating the input", () => {
  const items = ["one", "two", "three"];
  expect(moveItem(items, 2, 0)).toEqual(["three", "one", "two"]);
  expect(moveItem(items, 0, 1)).toEqual(["two", "one", "three"]);
  expect(moveItem(items, 0, 9)).toEqual(items);
  expect(items).toEqual(["one", "two", "three"]);
});

it("maps indexed agent paths to readable labels", () => {
  const draft = {
    ...emptyDraft(),
    prompts: [PROMPT_ID],
    policies: [POLICY_ID],
    skills: [SKILL_ID],
    subagents: [SUBAGENT_ID],
    tools: [
      { source: "mcp" as const, ref: MCP_ID, tools: [] },
      { source: "toolbox" as const, ref: TOOLBOX_ID, version: 2, tools: [] },
    ],
    rules: [
      { tool: "write_file", pattern: "*.md", action: "ask" as const },
      { tool: "", pattern: "", action: "ask" as const },
    ],
  };
  const labels = agentPathLabels(draft, {
    prompts: [{ id: PROMPT_ID, name: "Base prompt" }],
    policies: [{ id: POLICY_ID, name: "Safety" }],
    skills: [{ id: SKILL_ID, name: "Search" }],
    subagents: [{ id: SUBAGENT_ID, name: "Helper" }],
    toolboxes: [{ id: TOOLBOX_ID, name: "Orders" }],
  });
  expect(fieldLabel("tools.1.version", labels)).toBe(
    "Tools → Orders v2 → Version",
  );
  expect(fieldLabel("prompts.0", labels)).toBe("Prompt blocks → Base prompt");
  expect(fieldLabel("policies.0", labels)).toBe("Policies → Safety");
  expect(fieldLabel("skills.0", labels)).toBe("Skills → Search");
  expect(fieldLabel("subagents.0", labels)).toBe("Subagents → Helper");
  expect(fieldLabel("rules.0.pattern", labels)).toBe(
    "Rules → write_file (*.md) → Pattern",
  );
  expect(fieldLabel("rules.1", labels)).toBe("Rules → Rule 2");
});

const agentWith = (io: unknown) =>
  AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "expenses",
    ...(io === undefined ? {} : { io }),
  });

it.each([
  ["no declarations", undefined],
  ["an empty io", {}],
  ["empty sections", { input: {}, output: {} }],
  [
    "bare object schemas and an empty file list",
    { input: { schema: { type: "object" } }, output: { schema: { type: "object" }, files: [] } },
  ],
  [
    "omitted file settings and unusual schema parts",
    {
      output: {
        schema: {
          required: ["elsewhere", "total"],
          type: "object",
          properties: { total: { type: "number" } },
        },
        files: [{ name: "review.md" }, { name: "raw.csv", required: false }],
      },
    },
  ],
])("sends a legacy spec with %s back unchanged apart from the name", (_, io) => {
  const spec = agentWith(io);
  const { id: __, ...stored } = spec;
  expect(toInput({ ...toDraft(spec), name: "renamed" })).toStrictEqual({
    input: { ...stored, name: "renamed" },
  });
});

it("declares an expense result with a number, a choice and a required review file", () => {
  const draft = {
    ...emptyDraft(),
    name: "expenses",
    resultFields: [
      { name: "amount", type: "number" as const, required: true, description: "", enumValues: "" },
      { name: "decision", type: "enum" as const, required: true, description: "", enumValues: "approve, reject" },
    ],
    outputFiles: [{ name: "review.md", mediaType: "text/markdown", required: true }],
  };

  expect(toInput(draft)).toMatchObject({
    input: {
      io: {
        output: {
          schema: {
            type: "object",
            properties: {
              amount: { type: "number" },
              decision: { type: "string", enum: ["approve", "reject"] },
            },
            required: ["amount", "decision"],
            additionalProperties: false,
          },
          files: [{ name: "review.md", mediaType: "text/markdown", required: true }],
        },
      },
    },
  });
});

it("keeps unsupported result schema parts when a supported field changes", () => {
  const lines = { type: "array", items: { type: "object", properties: { sku: { type: "string" } } } };
  const spec = agentWith({
    output: {
      schema: {
        type: "object",
        title: "Expense",
        $defs: { id: { type: "string" } },
        properties: {
          lines,
          amount: { type: "number", minimum: 0 },
          owner: { $ref: "#/$defs/id" },
        },
        required: ["lines", "ghost"],
        additionalProperties: true,
      },
    },
  });
  const draft = toDraft(spec);
  expect(draft.resultFields.map((field) => field.name)).toEqual(["amount"]);

  const saved = toInput({
    ...draft,
    resultFields: [{ ...draft.resultFields[0]!, required: true }],
  });
  expect(saved).toHaveProperty("input.io.output.schema", {
    ...spec.io!.output!.schema,
    required: ["lines", "amount", "ghost"],
  });
});

it("reports invalid results and conflicting files at their field paths", () => {
  const field = { type: "string" as const, required: false, description: "", enumValues: "" };
  const file = { mediaType: "", required: false };
  expect(
    toInput({
      ...emptyDraft(),
      name: "a",
      resultFields: [
        { ...field, name: "" },
        { ...field, name: "decision", type: "enum" },
        { ...field, name: "decision" },
      ],
      outputFiles: [
        { ...file, name: "review.md" },
        { ...file, name: " review.md", mediaType: "not a type" },
        { ...file, name: "a/b" },
      ],
    }),
  ).toMatchObject({
    issues: {
      "io.output.schema.0.name": expect.any(String),
      "io.output.schema.1.enumValues": expect.any(String),
      "io.output.schema.2.name": expect.any(String),
      "io.output.files.1.name": expect.any(String),
      "io.output.files.1.mediaType": expect.any(String),
      "io.output.files.2.name": expect.any(String),
    },
  });
});

it.each([
  ["a non-object root", { type: "array", items: { type: "string" } }],
  ["a keyword the engine cannot compile", { type: "object", properties: { a: { not: { type: "string" } } } }],
])("blocks a stored result schema with %s until it is removed", (_, schema) => {
  const draft = toDraft(agentWith({ output: { schema } }));
  expect(toInput(draft)).toHaveProperty(["issues", "io.output.schema"]);
  const removed = toInput({ ...draft, resultSchemaBase: undefined, resultFields: [] });
  expect(removed).toHaveProperty("input");
  expect(removed).not.toHaveProperty("input.io");
});

it("keeps the transforms Studio has no editor for when the draft is saved", () => {
  const stored = AgentSpec.Info.parse({
    id: AGENT_ID,
    name: "clerk",
    transforms: [
      {
        id: "plain",
        type: "normalize.unicode",
        stage: "input",
        order: 1,
        maxChars: 1000,
      },
    ],
  });
  const saved = toInput({ ...toDraft(stored), description: "edited" });
  expect("input" in saved && saved.input.transforms).toEqual(stored.transforms);
});
