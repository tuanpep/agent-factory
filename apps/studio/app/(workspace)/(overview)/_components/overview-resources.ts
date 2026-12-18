import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Catalog } from "@xone/contracts/catalog";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";

import type { ResourceState } from "@/app/_lib/use-request";

export type Resource<T> = ResourceState<T> & { reload: () => void };

export type Loadable = {
  data: unknown;
  error: unknown;
  reload: () => void;
};

export type OverviewResources = {
  agents: Resource<AgentSpec.Detail[]>;
  toolboxes: Resource<Toolbox.Summary[]>;
  registry: Resource<Registry.Summary[]>;
  tools: Resource<Catalog.Tool[]>;
};
