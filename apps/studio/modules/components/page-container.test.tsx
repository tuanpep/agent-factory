import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { render } from "../../test/render";
import { EditorGrid, EditorPage } from "./editor-page";
import { FormSection } from "./form-section";
import { PageContainer, PAGE_WIDTHS } from "./page-container";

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

describe("EditorPage and EditorGrid", () => {
  it("renders the page header inside the capped container", () => {
    render(
      <EditorPage
        title="Agent"
        breadcrumbs={<a href="/agents">Agents</a>}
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

  it("renders main and aside slots", () => {
    render(
      <EditorGrid
        main={<div>Main column</div>}
        aside={<div>Effective config</div>}
      />,
    );
    expect(screen.getByText("Main column")).toBeInTheDocument();
    expect(screen.getByText("Effective config")).toBeInTheDocument();
  });

  it("renders only main when no aside is supplied", () => {
    render(<EditorGrid main={<div>Main only</div>} />);
    expect(screen.getByText("Main only")).toBeInTheDocument();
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
