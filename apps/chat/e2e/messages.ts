import { mergeMessages } from "@xone/ui/i18n/messages";

import sharedEn from "../../../packages/ui/src/messages/en.json";
import sharedVi from "../../../packages/ui/src/messages/vi.json";
import ownEn from "../messages/en.json";
import ownVi from "../messages/vi.json";

/** What the app renders: the shared catalog plus its own. */
export const en = mergeMessages(sharedEn, ownEn) as unknown as typeof sharedEn &
  typeof ownEn;
export const vi = mergeMessages(sharedVi, ownVi) as unknown as typeof sharedVi &
  typeof ownVi;
