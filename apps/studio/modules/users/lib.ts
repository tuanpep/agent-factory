import { Auth } from "@xone/contracts/auth";

import { toIssues, type Issues } from "../lib/issues";

type Role = Auth.User["role"];

export function createUserInput(form: {
  email: string;
  name: string;
  role: Role;
  password: string;
}): { input: Auth.CreateUserInput } | { issues: Issues } {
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

export function updateUserInput(form: {
  name: string;
  role: Role;
  disabled: boolean;
}): { input: Auth.UpdateUserInput } | { issues: Issues } {
  const parsed = Auth.UpdateUserInput.safeParse({
    name: form.name.trim(),
    role: form.role,
    disabled: form.disabled,
  });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}

export function resetPasswordInput(
  password: string,
): { input: Auth.ResetPasswordInput } | { issues: Issues } {
  const parsed = Auth.ResetPasswordInput.safeParse({ password });
  return parsed.success
    ? { input: parsed.data }
    : { issues: toIssues(parsed.error.issues) };
}
