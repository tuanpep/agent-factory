import type { AccountSettingsSource } from "@xone/ui/components/settings-panel";

import { client } from "@/modules/auth/client";

/** Linked sign-in methods for the shared settings dialog. */
export function accountSource(
  navigate = (url: string) => window.location.assign(url),
): AccountSettingsSource {
  return {
    load: () => client.auth.identities(),
    unlink: (provider, subject) =>
      client.auth.unlinkIdentity(provider, subject),
    providers: async () => client.auth.ssoProviders(),
    connect: async (provider) => {
      const { pathname, search, hash } = window.location;
      const { authorizationUrl } = await client.auth.linkIdentityStart({
        provider,
        next: `${pathname}${search}${hash}`,
      });
      navigate(authorizationUrl);
    },
  };
}

export const accountSettings = accountSource();
