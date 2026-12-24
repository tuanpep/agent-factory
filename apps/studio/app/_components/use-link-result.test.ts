// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import { useLinkResult } from "./use-link-result";

afterEach(() => window.history.replaceState(null, "", "/"));

const address = () =>
  `${window.location.pathname}${window.location.search}${window.location.hash}`;

it("takes the result out of the address and forgets it when cleared", () => {
  window.history.replaceState(null, "", "/?chat=1&ssoError=cancelled#end");
  const { result } = renderHook(() => useLinkResult());

  expect(result.current[0]).toEqual({ linked: false, error: "cancelled" });
  expect(address()).toBe("/?chat=1#end");
  act(() => result.current[1]());
  expect(result.current[0]).toBeUndefined();
});

it("ignores an unknown value and still removes it", () => {
  window.history.replaceState(null, "", "/?ssoError=%3Cscript%3E");
  const { result } = renderHook(() => useLinkResult());

  expect(result.current[0]).toBeUndefined();
  expect(address()).toBe("/");
});
