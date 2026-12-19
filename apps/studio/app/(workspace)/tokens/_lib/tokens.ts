import type { Auth } from "@xone/contracts/auth";

export function tokenRowKey(token: Auth.Token): string {
  return token.id;
}
