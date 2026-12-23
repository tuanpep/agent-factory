import { Auth } from "@xone/contracts/auth";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type CreateUserForm = {
  email: string;
  name: string;
  role: string;
};

export type UpdateUserForm = {
  name: string;
  role: string;
  disabled: boolean;
  /** Empty clears it. */
  region?: string;
};

/** Validates a new account invite with the contracts schema; email and name are trimmed. */
export function validateCreateUser(
  form: CreateUserForm,
): { input: Auth.InviteUserInput } | { issues: Issues } {
  const parsed = Auth.InviteUserInput.safeParse({
    email: form.email.trim(),
    name: form.name.trim(),
    role: form.role,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** Validates an in-place account edit with the contracts schema. */
export function validateUpdateUser(
  form: UpdateUserForm,
): { input: Auth.UpdateUserInput } | { issues: Issues } {
  const parsed = Auth.UpdateUserInput.safeParse({
    name: form.name.trim(),
    role: form.role,
    disabled: form.disabled,
    region:
      form.region === undefined ? undefined : form.region.trim() || null,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** True when an edit changes the saved name, role, region or disabled flag. */
export function updateUserChanged(
  user: Pick<Auth.User, "name" | "role" | "disabled" | "region">,
  form: UpdateUserForm,
): boolean {
  return (
    form.name.trim() !== user.name ||
    form.role !== user.role ||
    form.disabled !== user.disabled ||
    (form.region !== undefined && form.region.trim() !== (user.region ?? ""))
  );
}
