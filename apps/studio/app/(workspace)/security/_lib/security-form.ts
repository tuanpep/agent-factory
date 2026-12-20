import { Auth } from "@xone/contracts/auth";

export function validatePasskeyName(
  name: string,
): { input: string } | { issue: "required" } {
  const parsed = Auth.PasskeyRegistrationInput.shape.name.safeParse(
    name.trim(),
  );
  return parsed.success ? { input: parsed.data } : { issue: "required" };
}

export function validateMfaCode(
  code: string,
): { input: Auth.MfaCodeInput } | { issue: "required" } {
  const parsed = Auth.MfaCodeInput.safeParse({ code: code.trim() });
  return parsed.success ? { input: parsed.data } : { issue: "required" };
}

export function recoveryCodesText(codes: string[]) {
  return `${codes.join("\n")}\n`;
}
