import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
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
  onGuarded,
  onConfirmLeave,
  onNavigate,
}: {
  draft: unknown;
  saved: unknown;
  options?: DirtyGuardOptions;
  onGuarded?: () => void;
  onConfirmLeave?: (allowed: boolean) => void;
  onNavigate?: (prevented: boolean) => void;
}) {
  const guard = useDirtyGuard(draft, saved, options);
  return (
    <div>
      <span data-testid="dirty">{String(guard.dirty)}</span>
      <button
        type="button"
        onClick={() => {
          guard.guard(() => onGuarded?.());
        }}
      >
        Guarded action
      </button>
      <button
        type="button"
        onClick={() => {
          void guard
            .confirmLeave()
            .then((allowed) => onConfirmLeave?.(allowed));
        }}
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

function LinkHarness({
  onNavigate,
}: {
  onNavigate: (prevented: boolean) => void;
}) {
  const guard = useDirtyGuard("changed", "saved");
  return (
    <a
      href="#next"
      onClick={(event) => {
        let prevented = false;
        guard.onNavigate({
          preventDefault: () => {
            prevented = true;
          },
        });
        if (prevented) event.preventDefault();
        onNavigate(prevented);
      }}
    >
      Navigate link
    </a>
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

  it("uses ConfirmModal for in-app navigation and returns focus to the trigger on cancel", async () => {
    const nativeConfirm = vi.spyOn(window, "confirm");
    const onNavigate = vi.fn();
    render(<Harness draft="changed" saved="saved" onNavigate={onNavigate} />);
    const trigger = screen.getByRole("button", { name: "Navigate" });
    trigger.focus();

    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", {
      name: "Unsaved changes",
    });
    expect(dialog).toHaveTextContent(
      "You have unsaved changes. Leave this page?",
    );
    expect(nativeConfirm).not.toHaveBeenCalled();
    expect(onNavigate).toHaveBeenCalledWith(true);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("resumes the blocked link only after confirmation", async () => {
    const onNavigate = vi.fn();
    render(<LinkHarness onNavigate={onNavigate} />);
    const link = screen.getByRole("link", { name: "Navigate link" });
    link.focus();

    fireEvent.click(link);
    expect(onNavigate).toHaveBeenCalledWith(true);
    const dialog = await screen.findByRole("dialog", {
      name: "Unsaved changes",
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onNavigate).toHaveBeenLastCalledWith(false));
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });

  it("confirms guarded actions with ConfirmModal", async () => {
    const onGuarded = vi.fn();
    const { rerender } = render(
      <Harness draft="saved" saved="saved" onGuarded={onGuarded} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Guarded action" }));
    expect(onGuarded).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    onGuarded.mockReset();
    rerender(<Harness draft="changed" saved="saved" onGuarded={onGuarded} />);
    const trigger = screen.getByRole("button", { name: "Guarded action" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", {
      name: "Unsaved changes",
    });
    expect(onGuarded).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onGuarded).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("resolves confirmLeave from the ConfirmModal result", async () => {
    const onConfirmLeave = vi.fn();
    render(
      <Harness draft="changed" saved="saved" onConfirmLeave={onConfirmLeave} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    const first = await screen.findByRole("dialog", {
      name: "Unsaved changes",
    });
    fireEvent.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onConfirmLeave).toHaveBeenCalledWith(false));

    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    const second = await screen.findByRole("dialog", {
      name: "Unsaved changes",
    });
    fireEvent.click(within(second).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onConfirmLeave).toHaveBeenLastCalledWith(true));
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
