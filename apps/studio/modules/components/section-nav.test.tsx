import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import { SectionNav } from "./section-nav";
import { SectionTabs } from "./section-tabs";

describe("SectionNav", () => {
  it("deep-links to #section anchors and reports selection", () => {
    const onSelect = vi.fn();
    render(
      <SectionNav
        items={[
          { id: "basics", label: "Basics" },
          { id: "prompt", label: "Prompt", badge: "2" },
        ]}
        active="prompt"
        onSelect={onSelect}
      />,
    );
    const nav = screen.getByRole("navigation", { name: "Sections" });
    expect(nav).toBeInTheDocument();
    const basics = screen.getByRole("link", { name: "Basics" });
    const prompt = screen.getByRole("link", { name: /Prompt/ });
    expect(basics).toHaveAttribute("href", "#basics");
    expect(prompt).toHaveAttribute("href", "#prompt");
    expect(prompt).toHaveAttribute("aria-current", "location");
    fireEvent.click(basics);
    expect(onSelect).toHaveBeenCalledWith("basics");
  });
});

function TabHarness({ onTab }: { onTab: (value: string) => void }) {
  const [value, setValue] = useState("general");
  return (
    <SectionTabs
      ariaLabel="Toolbox sections"
      value={value}
      onChange={(next) => {
        onTab(next);
        setValue(next);
      }}
      items={[
        {
          value: "general",
          label: "General",
          content: <p>General content</p>,
        },
        {
          value: "operations",
          label: "Operations",
          badge: "1",
          content: <p>Operations content</p>,
        },
      ]}
    />
  );
}

it("SectionTabs calls the deep-link callback on tab change", () => {
  const onTab = vi.fn();
  render(<TabHarness onTab={onTab} />);
  expect(screen.getByText("General content")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: /Operations/ }));
  expect(onTab).toHaveBeenCalledWith("operations");
  expect(screen.getByRole("tab", { name: /Operations/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(screen.getByText("Operations content")).toBeInTheDocument();
});

it("SectionTabs uses the shared section label by default", () => {
  render(
    <SectionTabs
      value="general"
      onChange={() => {}}
      items={[{ value: "general", label: "General" }]}
    />,
  );
  expect(screen.getByRole("tablist", { name: "Sections" })).toBeInTheDocument();
});
