import { fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import {
  canonicalSnapshot,
  useDirtyGuard,
  type DirtyGuardOptions,
} from "./dirty-guard";
import { UnsavedGuard } from "./unsaved-guard";

function beforeUnload() {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

function Harness({
  draft,
  saved,
  options,
  onGuard,
  onConfirmLeave,
  onNavigate,
}: {
  draft: unknown;
  saved: unknown;
  options?: DirtyGuardOptions;
  onGuard?: (result: string | undefined) => void;
  onConfirmLeave?: (allowed: boolean) => void;
  onNavigate?: (prevented: boolean) => void;
}) {
  const guard = useDirtyGuard(draft, saved, options);
  return (
    <div>
      <span data-testid="dirty">{String(guard.dirty)}</span>
      <button type="button" onClick={() => onGuard?.(guard.guard(() => "ran"))}>
        Guarded action
      </button>
      <button
        type="button"
        onClick={() => onConfirmLeave?.(guard.confirmLeave())}
      >
        Leave
      </button>
      <button
        type="button"
        onClick={() => {
          let prevented = false;
          guard.onNavigate({
            preventDefault: () => {
              prevented = true;
            },
          });
          onNavigate?.(prevented);
        }}
      >
        Navigate
      </button>
    </div>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useDirtyGuard", () => {
  it("compares canonical snapshots and warns before unload only when dirty", () => {
    const { rerender } = render(
      <Harness
        draft={{ a: 1, nested: [{ x: 1, y: 2 }] }}
        saved={{ nested: [{ y: 2, x: 1 }], a: 1 }}
      />,
    );
    expect(screen.getByTestId("dirty")).toHaveTextContent("false");
    expect(beforeUnload().defaultPrevented).toBe(false);

    rerender(
      <Harness
        draft={{ a: 2, nested: [{ x: 1, y: 2 }] }}
        saved={{ nested: [{ y: 2, x: 1 }], a: 1 }}
      />,
    );
    expect(screen.getByTestId("dirty")).toHaveTextContent("true");
    expect(beforeUnload().defaultPrevented).toBe(true);
  });

  it("confirms before guarded actions and Studio-owned navigation", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const onGuard = vi.fn();
    const onConfirmLeave = vi.fn();
    const onNavigate = vi.fn();
    render(
      <Harness
        draft="changed"
        saved="saved"
        onGuard={onGuard}
        onConfirmLeave={onConfirmLeave}
        onNavigate={onNavigate}
      />,
    );
    expect(screen.getByTestId("dirty")).toHaveTextContent("true");

    fireEvent.click(screen.getByRole("button", { name: "Guarded action" }));
    expect(confirm).toHaveBeenCalledWith(
      "You have unsaved changes. Leave this page?",
    );
    expect(onGuard).toHaveBeenCalledWith(undefined);

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(onConfirmLeave).toHaveBeenCalledWith(false);

    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    expect(onNavigate).toHaveBeenCalledWith(true);

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Guarded action" }));
    expect(onGuard).toHaveBeenLastCalledWith("ran");
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(onConfirmLeave).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "Navigate" }));
    expect(onNavigate).toHaveBeenLastCalledWith(false);
  });

  it("skips the guard when disabled", () => {
    render(
      <Harness draft="changed" saved="saved" options={{ disabled: true }} />,
    );
    expect(screen.getByTestId("dirty")).toHaveTextContent("false");
    expect(beforeUnload().defaultPrevented).toBe(false);
  });

  it("stable-stringifies key order", () => {
    expect(canonicalSnapshot({ b: 1, a: { d: 2, c: 3 } })).toBe(
      canonicalSnapshot({ a: { c: 3, d: 2 }, b: 1 }),
    );
  });
});

it("UnsavedGuard still warns before unload when dirty", () => {
  const { rerender } = render(<UnsavedGuard dirty />);
  expect(beforeUnload().defaultPrevented).toBe(true);
  rerender(<UnsavedGuard dirty={false} />);
  expect(beforeUnload().defaultPrevented).toBe(false);
});
