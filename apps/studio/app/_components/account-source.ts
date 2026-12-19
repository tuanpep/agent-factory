import type { AccountSettingsSource } from "@xone/ui/components/settings-panel";

import { client } from "@/app/_lib/client";

/** Linked sign-in methods for the shared settings dialog. */
export const accountSettings: AccountSettingsSource = {
  load: () => client.auth.identities(),
  unlink: (provider, subject) => client.auth.unlinkIdentity(provider, subject),
};
