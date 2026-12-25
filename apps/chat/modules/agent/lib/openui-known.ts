import { Presentation } from "@xone/contracts/presentation";

/** True when Chat can render this envelope with the pinned library. */
export function known(presentation: Presentation.Info) {
  return (
    presentation.format === Presentation.CHAT.format &&
    presentation.library === Presentation.CHAT.library &&
    presentation.version === Presentation.CHAT.version
  );
}
