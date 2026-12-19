import type { Auth } from "@xone/contracts/auth";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";

import type { ResourceState } from "@/app/_lib/use-request";
import type { ExpectedVersions } from "../../_lib/toolbox-form";

export type NavigateHandler = (event: { preventDefault: () => void }) => void;

export type Loadable<T> = ResourceState<T> & { reload: () => void };

export type VersionsPanelProps = {
  detail?: Toolbox.Detail;
  user: Auth.User;
  expected: ExpectedVersions;
  dirty: boolean;
  busy?: boolean;
  onDetailChange: (detail: Toolbox.Detail) => void;
  onReviewChange: (record: ToolboxReview.Record) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
  onNavigate?: NavigateHandler;
};
