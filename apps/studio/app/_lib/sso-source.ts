import type { SignInSource } from "@xone/ui/components/sso-providers";

import { client } from "@/app/_lib/client";

/** This site's calls for the shared sign-in buttons. */
export const ssoSource: SignInSource = {
  providers: () => client.auth.ssoProviders(),
  start: (input) => client.auth.ssoStart(input),
};
