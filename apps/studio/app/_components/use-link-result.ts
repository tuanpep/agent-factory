import { SsoResult } from "@xone/contracts/sso-result";
import { useEffect, useState } from "react";

/**
 * How connecting a sign-in method ended, read once from the address the server returned to and then removed from it.
 * Use only in components rendered in the browser.
 */
export function useLinkResult() {
  const [result, setResult] = useState(() =>
    typeof window === "undefined"
      ? undefined
      : SsoResult.read(window.location.search),
  );
  useEffect(() => {
    if (SsoResult.present(window.location.search))
      window.history.replaceState(
        null,
        "",
        SsoResult.strip(window.location.href),
      );
  }, []);
  return [result, () => setResult(undefined)] as const;
}
