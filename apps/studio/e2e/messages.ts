import { mergeMessages } from "@xone/ui/i18n/messages";

import sharedEn from "../../../packages/ui/src/messages/en.json";
import ownEn from "../messages/en.json";

/** What the app renders in English: the shared catalog plus its own. */
export const en = mergeMessages(sharedEn, ownEn) as unknown as typeof sharedEn &
  typeof ownEn;
