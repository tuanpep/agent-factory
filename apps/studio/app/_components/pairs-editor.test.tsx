import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

import { render } from "@/test/render";
import { PairsEditor, type PairRow } from "./pairs-editor";

function Harness({ initial = [] }: { initial?: PairRow[] }) {
  const [value, setValue] = useState(initial);
  return <PairsEditor label="Fixed query" value={value} onChange={setValue} />;
}

describe("PairsEditor", () => {
  it("adds, edits and removes key/value rows", () => {
    render(<Harness />);
    expect(
      screen.getByRole("group", { name: "Fixed query" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    const key = screen.getByLabelText("Key 1");
    const value = screen.getByLabelText("Value 1");
    expect(key).toHaveAttribute("placeholder", "key");
    expect(value).toHaveAttribute("placeholder", "value");
    fireEvent.change(key, { target: { value: "limit" } });
    fireEvent.change(value, { target: { value: "10" } });
    expect(key).toHaveValue("limit");
    expect(value).toHaveValue("10");

    fireEvent.click(screen.getByRole("button", { name: "Remove row 1" }));
    expect(screen.queryByLabelText("Key 1")).not.toBeInTheDocument();
  });

  it("shows an error alert when supplied", () => {
    render(
      <PairsEditor
        label="Headers"
        value={[]}
        onChange={() => {}}
        error="Headers cannot be empty"
      />,
    );
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Headers cannot be empty");
    expect(screen.getByRole("group", { name: "Headers" })).toHaveAttribute(
      "aria-describedby",
      alert.id,
    );
    expect(alert).toHaveAttribute("id");
  });
});
