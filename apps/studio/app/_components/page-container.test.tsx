import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { render } from "@/test/render";
import { EditorPage } from "./editor-page";
import { FormSection } from "./form-section";
import { PageContainer, PAGE_WIDTHS } from "./page-container";
import { SectionPanels } from "./section-tabs";

describe("PageContainer", () => {
  it.each([
    ["agent", "880px"],
    ["registry", "880px"],
    ["toolbox", "1040px"],
    ["form", "760px"],
    ["ceiling", "640px"],
  ] as const)("caps the %s editor width at %s", (variant, width) => {
    render(
      <PageContainer variant={variant}>
        <p>Editor content</p>
      </PageContainer>,
    );
    const box = screen.getByText("Editor content").parentElement;
    expect(box).toHaveAttribute("data-page-width", variant);
    expect(box).toHaveStyle({ maxWidth: width });
  });

  it("leaves full-width lists uncapped", () => {
    render(
      <PageContainer>
        <p>List content</p>
      </PageContainer>,
    );
    const box = screen.getByText("List content").parentElement;
    expect(box).toHaveAttribute("data-page-width", "full");
    expect(box?.style.maxWidth).toBe("");
    expect(PAGE_WIDTHS.full).toBeUndefined();
  });
});

describe("EditorPage", () => {
  it("renders the page header inside the capped container", () => {
    render(
      <EditorPage
        title="Agent"
        breadcrumbs={<a href="#agents">Agents</a>}
        meta={<span>Draft</span>}
        actions={<button type="button">Delete</button>}
        width="toolbox"
      >
        <p>Body</p>
      </EditorPage>,
    );
    expect(screen.getByRole("heading", { name: "Agent" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Agents" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(
      screen.getByText("Body").closest("[data-page-width]"),
    ).toHaveAttribute("data-page-width", "toolbox");
  });

  it("puts the tab strip under the header and shows the active panel", () => {
    const items = [
      { value: "editor", label: "Editor", content: <p>Editor panel</p> },
      { value: "versions", label: "Versions", content: <p>Versions panel</p> },
    ];
    function Harness() {
      const [tab, setTab] = useState("editor");
      return (
        <EditorPage
          title="Agent"
          tabs={{
            items,
            value: tab,
            onChange: setTab,
            ariaLabel: "Agent sections",
          }}
        >
          <p>Notice</p>
          <SectionPanels items={items} />
        </EditorPage>
      );
    }
    render(<Harness />);
    const list = screen.getByRole("tablist", { name: "Agent sections" });
    const heading = screen.getByRole("heading", { name: "Agent" });
    expect(
      heading.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByText("Notice")).toBeInTheDocument();
    expect(screen.getByText("Editor panel")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Versions" }));
    expect(screen.getByRole("tab", { name: "Versions" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(screen.getByText("Versions panel")).toBeInTheDocument();
    expect(screen.queryByText("Editor panel")).not.toBeInTheDocument();
  });

  it("labels the tab strip with the shared section label by default", () => {
    render(
      <EditorPage
        title="Toolbox"
        tabs={{
          items: [{ value: "general", label: "General" }],
          value: "general",
          onChange: () => {},
        }}
      >
        <p>Body</p>
      </EditorPage>,
    );
    expect(
      screen.getByRole("tablist", { name: "Sections" }),
    ).toBeInTheDocument();
  });
});

describe("FormSection", () => {
  it("uses the anchor id and labels the region", () => {
    render(
      <FormSection
        id="basics"
        title="Basics"
        description="Core fields"
        actions={<button type="button">Reset</button>}
      >
        <p>Fields</p>
      </FormSection>,
    );
    const region = screen.getByRole("region", { name: "Basics" });
    expect(region).toHaveAttribute("id", "basics");
    expect(screen.getByText("Core fields")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reset" })).toBeInTheDocument();
  });

  it("still labels the region without a supplied id", () => {
    render(
      <FormSection title="Prompt">
        <p>Prompt body</p>
      </FormSection>,
    );
    expect(screen.getByRole("region", { name: "Prompt" })).toBeInTheDocument();
  });
});
