import type { AccountSettingsSource } from "@xone/ui/components/settings-panel";

import { client } from "@/modules/auth/client";

/** Linked sign-in methods for the shared settings dialog. */
export const accountSettings: AccountSettingsSource = {
  load: () => client.auth.identities(),
  unlink: (provider, subject) => client.auth.unlinkIdentity(provider, subject),
};
