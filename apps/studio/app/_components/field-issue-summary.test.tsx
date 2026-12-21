import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "./field-issue-summary";

describe("FieldIssueSummary", () => {
  it("lists readable labels anchored to field wrappers", () => {
    const onSelect = vi.fn();
    render(
      <FieldIssueSummary
        issues={{
          name: "Too short",
          "operations.0.path": "Required",
        }}
        labels={{ items: { "operations.0": "Get order" } }}
        onSelect={onSelect}
      />,
    );
    const summary = screen.getByRole("alert");
    expect(summary).toHaveAttribute("tabindex", "-1");
    expect(summary).toHaveTextContent("Fix these issues");
    const nameLink = screen.getByRole("link", { name: "Name" });
    expect(nameLink).toHaveAttribute("href", "#field-name");
    const pathLink = screen.getByRole("link", {
      name: "Operations → Get order → Path",
    });
    expect(pathLink).toHaveAttribute("href", "#field-operations-0-path");
    expect(summary).toHaveTextContent("Operations → Get order → Path");
    fireEvent.click(nameLink);
    expect(onSelect).toHaveBeenCalledWith("name");
  });

  it("renders localized field labels in the vi locale", () => {
    render(
      <FieldIssueSummary
        issues={{ "tools.0.path": "Bắt buộc" }}
        labels={{ items: { "tools.0": "Github" } }}
      />,
      { locale: "vi" },
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Sửa các lỗi sau");
    expect(
      screen.getByRole("link", { name: "Công cụ → Github → Đường dẫn" }),
    ).toBeInTheDocument();
  });

  it("renders nothing without issues", () => {
    render(<FieldIssueSummary issues={{}} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("focuses the first invalid field, including through a parent anchor", () => {
    render(
      <form>
        <div id={fieldAnchorId("name")}>
          <input aria-label="Agent name" />
        </div>
        <div id={fieldAnchorId("operations.0")}>
          <input aria-label="Operation path" />
        </div>
      </form>,
    );

    const focused = focusFirstInvalid({
      "operations.0.path": "Required",
      name: "Too short",
    });
    expect(focused).toBe("operations.0.path");
    expect(screen.getByLabelText("Operation path")).toHaveFocus();

    const next = focusFirstInvalid({ name: "Too short" });
    expect(next).toBe("name");
    expect(screen.getByLabelText("Agent name")).toHaveFocus();
    expect(focusFirstInvalid({})).toBeUndefined();
  });
});
