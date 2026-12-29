import { AgentPlugin } from "@xone/contracts/agent-plugin";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";

/** Something with a published version that a package can hold. */
export type ExportChoice = { id: string; name: string; description: string };

export type PluginExportForm = {
  name: string;
  version: string;
  description: string;
};

/** `latest` points at a skill's newest published version, so a skill without it has none. */
export function publishedSkills(items: Registry.Item[]): ExportChoice[] {
  return byName(
    items.filter(
      (item) => item.kind === "skill" && item.labels.latest !== undefined,
    ),
  );
}

type Toolboxes = {
  list: () => Promise<Toolbox.Summary[]>;
  version: (id: string, version: number) => Promise<Toolbox.VersionDetail>;
};

/**
 * Toolboxes whose published version connects an HTTP MCP server. The list does not say what a toolbox is made of, so
 * each published version is read; one that cannot be read stays listed and the export says why it is left out.
 */
export async function publishedMcpToolboxes(
  toolboxes: Toolboxes,
): Promise<ExportChoice[]> {
  const published = (await toolboxes.list()).flatMap((toolbox) =>
    toolbox.publishedVersion === null || toolbox.yankedAt
      ? []
      : [{ toolbox, version: toolbox.publishedVersion }],
  );
  const mcp = await Promise.all(
    published.map(({ toolbox, version }) =>
      toolboxes
        .version(toolbox.id, version)
        .then((detail) =>
          detail.spec.sources.some((source) => source.type === "mcp"),
        )
        .catch(() => true),
    ),
  );
  return byName(
    published.filter((_, index) => mcp[index]).map(({ toolbox }) => toolbox),
  );
}

function byName(items: ExportChoice[]): ExportChoice[] {
  return items
    .map(({ id, name, description }) => ({ id, name, description }))
    .toSorted((left, right) => left.name.localeCompare(right.name));
}

export function matching(choices: ExportChoice[], search: string) {
  const needle = search.trim().toLowerCase();
  return needle
    ? choices.filter((choice) =>
        `${choice.name} ${choice.description}`.toLowerCase().includes(needle),
      )
    : choices;
}

export type PluginExportIssues = Partial<Record<keyof PluginExportForm, true>>;

/** The request a filled form makes, or which fields the contract refuses. */
export function exportInput(
  form: PluginExportForm,
  ids: Iterable<string>,
):
  | {
      input: {
        name: string;
        version?: string;
        description?: string;
        items: { id: string }[];
      };
    }
  | { issues: PluginExportIssues } {
  const name = form.name.trim();
  const version = form.version.trim() || undefined;
  const description = form.description.trim() || undefined;
  const { shape } = AgentPlugin.ExportQuery;
  const issues: PluginExportIssues = {
    ...(shape.name.safeParse(name).success ? {} : { name: true }),
    ...(shape.version.safeParse(version).success ? {} : { version: true }),
    ...(shape.description.safeParse(description).success
      ? {}
      : { description: true }),
  };
  if (Object.keys(issues).length) return { issues };
  return {
    input: {
      name,
      ...(version === undefined ? {} : { version }),
      ...(description === undefined ? {} : { description }),
      items: [...ids].map((id) => ({ id })),
    },
  };
}
