import { Auth } from "@xone/contracts/auth";

import { toIssues, type Issues } from "@/app/_lib/issues";

export type CreateUserForm = {
  email: string;
  name: string;
  role: string;
  password: string;
};

export type UpdateUserForm = {
  name: string;
  role: string;
  disabled: boolean;
};

export type ResetPasswordForm = {
  password: string;
};

/** Validates a new account with the contracts schema; email and name are trimmed. */
export function validateCreateUser(
  form: CreateUserForm,
): { input: Auth.CreateUserInput } | { issues: Issues } {
  const parsed = Auth.CreateUserInput.safeParse({
    email: form.email.trim(),
    name: form.name.trim(),
    role: form.role,
    password: form.password,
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
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** Validates an admin password reset with the contracts schema. */
export function validateResetPassword(
  form: ResetPasswordForm,
): { input: Auth.ResetPasswordInput } | { issues: Issues } {
  const parsed = Auth.ResetPasswordInput.safeParse({
    password: form.password,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

/** True when an edit changes the saved name, role or disabled flag. */
export function updateUserChanged(
  user: Pick<Auth.User, "name" | "role" | "disabled">,
  form: UpdateUserForm,
): boolean {
  return (
    form.name.trim() !== user.name ||
    form.role !== user.role ||
    form.disabled !== user.disabled
  );
}
