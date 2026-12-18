import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../../test/render";
import { OrderedList } from "./ordered-list";

function Harness({ onMove }: { onMove?: (from: number, to: number) => void }) {
  const [items, setItems] = useState([
    "Read rule",
    "Write rule",
    "Delete rule",
  ]);
  return (
    <OrderedList
      label="Policies"
      items={items}
      getKey={(item) => item}
      getLabel={(item) => item}
      onMove={(from, to) => {
        onMove?.(from, to);
        setItems((current) => {
          const next = [...current];
          const [moved] = next.splice(from, 1);
          if (moved !== undefined) next.splice(to, 0, moved);
          return next;
        });
      }}
    >
      {(item) => <span>{item}</span>}
    </OrderedList>
  );
}

describe("OrderedList", () => {
  it("reorders with item-named up/down controls", () => {
    const onMove = vi.fn();
    render(<Harness onMove={onMove} />);
    const list = screen.getByRole("list", { name: "Policies" });
    expect(list).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Move Read rule up" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Move Delete rule down" }),
    ).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Move Write rule up" }));
    expect(onMove).toHaveBeenCalledWith(1, 0);
    const items = screen.getAllByRole("listitem");
    expect(within(items[0]!).getByText("Write rule")).toBeInTheDocument();
    expect(within(items[1]!).getByText("Read rule")).toBeInTheDocument();
  });
});
