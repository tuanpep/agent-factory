import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { ConfirmModal } from "./confirm-modal";
import { DeleteButton } from "./delete-button";

describe("ConfirmModal", () => {
  it("has an accessible title, traps focus and closes on Escape", async () => {
    const onClose = vi.fn();
    render(
      <ConfirmModal
        opened
        onClose={onClose}
        onConfirm={() => {}}
        title="Delete agent"
      >
        This cannot be undone.
      </ConfirmModal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Delete agent" });
    expect(dialog).toHaveTextContent("This cannot be undone.");
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onConfirm and closes on success, stays open on false", async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn(() => true);
    const { unmount } = render(
      <ConfirmModal
        opened
        onClose={onClose}
        onConfirm={onConfirm}
        title="Publish"
        confirmLabel="Publish"
      >
        Publish this toolbox?
      </ConfirmModal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    unmount();

    const onCloseAgain = vi.fn();
    render(
      <ConfirmModal
        opened
        onClose={onCloseAgain}
        onConfirm={() => false}
        title="Publish"
        confirmLabel="Publish"
      >
        Publish this toolbox?
      </ConfirmModal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onCloseAgain).not.toHaveBeenCalled();
  });

  it("returns focus to the trigger when cancelled after an initially-open mount", async () => {
    function FocusHarness() {
      const [opened, setOpened] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpened(true)}>
            Open dialog
          </button>
          {opened && (
            <ConfirmModal
              opened
              onClose={() => setOpened(false)}
              onConfirm={() => {}}
              title="Leave page"
            >
              Leave this page?
            </ConfirmModal>
          )}
        </>
      );
    }
    render(<FocusHarness />);
    const trigger = screen.getByRole("button", { name: "Open dialog" });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Leave page" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("blocks close while pending", async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    render(
      <ConfirmModal
        opened
        onClose={onClose}
        onConfirm={onConfirm}
        title="Roll back"
        confirmLabel="Roll back"
        pending
      >
        Roll back to version 1?
      </ConfirmModal>,
    );
    const dialog = screen.getByRole("dialog", { name: "Roll back" });
    expect(
      within(dialog).getByRole("button", { name: "Cancel" }),
    ).toBeDisabled();
    expect(
      within(dialog).getByRole("button", { name: "Roll back" }),
    ).toBeDisabled();
    expect(
      within(dialog).queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Roll back" }));
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("blocks close while the confirm promise is running", async () => {
    const onClose = vi.fn();
    let settle: () => void = () => {};
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          settle = resolve;
        }),
    );
    render(
      <ConfirmModal
        opened
        onClose={onClose}
        onConfirm={onConfirm}
        title="Publish"
        confirmLabel="Publish"
      >
        Publish this toolbox?
      </ConfirmModal>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Publish" }));
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      settle();
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("DeleteButton compatibility", () => {
  it("opens the shared confirmation and awaits onConfirm", async () => {
    const onConfirm = vi.fn(() => true);
    render(<DeleteButton name="My agent" onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete" });
    expect(dialog).toHaveTextContent("Delete My agent? This cannot be undone.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("respects disabled and keeps the modal open when confirmation returns false", async () => {
    const onConfirm = vi.fn(() => false);
    const { rerender } = render(
      <DeleteButton name="My agent" onConfirm={onConfirm} disabled />,
    );
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();

    rerender(<DeleteButton name="My agent" onConfirm={onConfirm} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onConfirm).toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Delete" })).toBeInTheDocument();
  });
});
