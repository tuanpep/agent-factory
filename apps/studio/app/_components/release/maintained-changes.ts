import { canMaintainItem, type Maintainer } from "@/app/_lib/maintainers";
import { isAdmin, type RoleUser } from "@/app/_lib/roles";
import { mayBuild } from "@/app/_lib/workspace-scope";
import type { ChangeAdapter, ChangeEdit, ChangeView } from "./changes";

export type MaintainedChangesApi<T extends ChangeView = ChangeView> = {
  list: () => Promise<T[]>;
  open: ChangeAdapter<T>["open"];
  update: (
    changeID: string,
    input: Omit<ChangeEdit, "spec"> & Record<string, unknown>,
  ) => Promise<T>;
  submit: (
    changeID: string,
    input: { expectedRevision: number; note?: string },
  ) => Promise<T>;
  approve: (
    changeID: string,
    input: { expectedRevision: number; note?: string },
  ) => Promise<T>;
  reject: (
    changeID: string,
    input: { expectedRevision: number; note?: string },
  ) => Promise<T>;
  rebase: (changeID: string, input: { expectedRevision: number }) => Promise<T>;
};

/**
 * Change requests on resources kept by maintainers (agents and library items): authors never approve their own,
 * admins may decide any, and the edit sends the spec's fields beside the revision.
 */
export function maintainedChanges<T extends ChangeView>({
  cacheKey,
  api,
  user,
  maintainers,
  baseVersion,
}: {
  cacheKey: string;
  api: MaintainedChangesApi<T>;
  user: RoleUser;
  maintainers: readonly Maintainer[];
  baseVersion: number;
}): ChangeAdapter<T> {
  const maintains = canMaintainItem(user, maintainers);
  const builds = mayBuild(user);
  const live = (change: T) =>
    builds && change.state !== "approved" && change.state !== "superseded";
  const edit = (change: T) => change.authorID === user.id && live(change);
  const decision = (change: T, note: string) => ({
    expectedRevision: change.revision,
    ...(note ? { note } : {}),
  });
  return {
    cacheKey,
    readOnly: !builds,
    list: api.list,
    open: api.open,
    update: (change, { spec, ...rest }) =>
      api.update(change.id, { ...spec, ...rest }),
    submit: (change, note) => api.submit(change.id, decision(change, note)),
    approve: (change, note) => api.approve(change.id, decision(change, note)),
    reject: (change, note) => api.reject(change.id, decision(change, note)),
    rebase: (change) =>
      api.rebase(change.id, { expectedRevision: change.revision }),
    can: {
      edit,
      submit: (change) =>
        edit(change) &&
        (change.state !== "submitted" ||
          change.review?.revision !== change.revision),
      rebase: (change) =>
        live(change) &&
        (change.authorID === user.id || maintains || isAdmin(user)),
      decide: (change) =>
        isAdmin(user) || (maintains && change.authorID !== user.id),
    },
    base: { initial: baseVersion },
  };
}
