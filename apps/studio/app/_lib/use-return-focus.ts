import { useEffect } from "react";

/**
 * Puts the keyboard back where a dialog was opened from. Mantine does this only for a dialog that stays mounted; use
 * this for one its caller removes on close.
 */
export function useReturnFocus(opened: boolean) {
  useEffect(() => {
    if (!opened) return;
    const opener = document.activeElement;
    return () => {
      // After the dialog's own focus handling, and only when nothing else took the focus.
      setTimeout(() => {
        if (document.activeElement !== document.body) return;
        const target =
          opener instanceof HTMLElement && opener.isConnected
            ? opener
            : // The action can remove the control that opened it.
              document.getElementById("main-content");
        target?.focus({ preventScroll: true });
      });
    };
  }, [opened]);
}
