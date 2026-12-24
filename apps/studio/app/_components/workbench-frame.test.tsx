import { fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { WorkbenchFrame, type WorkbenchTabs } from "./workbench-frame";

const section = (value: string, label: string, count?: number) => ({
  value,
  label,
  count,
  content: <p>{`${label} panel`}</p>,
});

function tabs(value: string, onChange = vi.fn()): WorkbenchTabs {
  return {
    value,
    onChange,
    // Declared out of order: the frame owns the order.
    groups: {
      settings: [section("maintainers", "Maintainers")],
      release: [section("versions", "Versions"), section("labels", "Labels")],
      build: [section("editor", "Content", 2), section("auth", "Auth", 1)],
      test: [],
    },
  };
}

it("shows only the supported tabs, in a fixed order", () => {
  render(<WorkbenchFrame title="safety" tabs={tabs("editor")} />);

  expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
    "Build3",
    "Release",
    "Settings",
  ]);
  expect(screen.getByText("Content panel")).toBeInTheDocument();
});

it("selects the tab that holds the section and reports section values", () => {
  const onChange = vi.fn();
  render(<WorkbenchFrame title="safety" tabs={tabs("labels", onChange)} />);

  expect(screen.getByRole("tab", { name: "Release" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByText("Labels panel")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: "Versions" }));
  expect(onChange).toHaveBeenLastCalledWith("versions");
  fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
  expect(onChange).toHaveBeenLastCalledWith("maintainers");
});

it("falls back to the first section for an unknown value", () => {
  render(<WorkbenchFrame title="safety" tabs={tabs("nope")} />);

  expect(screen.getByText("Content panel")).toBeInTheDocument();
});

it("shows the status, one primary action and the overflow menu", async () => {
  const onPrimary = vi.fn();
  const onDelete = vi.fn();
  render(
    <WorkbenchFrame
      title="safety"
      status="v2 is live"
      primary={{ label: "Make v3 live", onClick: onPrimary }}
      menu={{
        export: { label: "Export", onClick: vi.fn() },
        delete: {
          label: "Delete",
          onClick: onDelete,
          disabled: true,
          disabledReason: "Two agents use it.",
        },
      }}
    >
      <p>Body</p>
    </WorkbenchFrame>,
  );

  expect(screen.getByText("v2 is live")).toBeInTheDocument();
  expect(screen.queryByRole("tab")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Make v3 live" }));
  expect(onPrimary).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  const remove = await screen.findByRole("menuitem", { name: /^Delete/ });
  expect(remove).toBeDisabled();
  expect(remove).toHaveTextContent("Two agents use it.");
});

it("submits the surrounding form and shows a side panel", () => {
  const onSubmit = vi.fn((event) => event.preventDefault());
  render(
    <form onSubmit={onSubmit}>
      <WorkbenchFrame
        title="clerk"
        primary={{ label: "Save draft", submit: true }}
        aside={{ label: "Try it", content: <p>Session</p> }}
      />
    </form>,
  );

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(
    screen.getByRole("complementary", { name: "Try it" }),
  ).toHaveTextContent("Session");
});
