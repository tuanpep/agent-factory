import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { CollectionCard } from "./collection-card";
import { CollectionEditor } from "./collection-editor";

describe("CollectionEditor", () => {
  it("puts the add action at the section header and shows the empty state", () => {
    const onAdd = vi.fn();
    render(
      <CollectionEditor
        title="Credentials"
        description="Secret references only"
        addLabel="Add credential"
        onAdd={onAdd}
        isEmpty
        emptyDescription="Reference a secret from Secrets."
      >
        <p>Never shown when empty</p>
      </CollectionEditor>,
    );
    const region = screen.getByRole("region", { name: "Credentials" });
    expect(region).toBeInTheDocument();
    expect(screen.getByText("No items yet.")).toBeInTheDocument();
    expect(
      screen.getByText("Reference a secret from Secrets."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Never shown when empty"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add credential" }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it("renders cards when items exist", () => {
    render(
      <CollectionEditor title="Operations" isEmpty={false}>
        <p>Get order</p>
      </CollectionEditor>,
    );
    expect(screen.getByText("Get order")).toBeInTheDocument();
    expect(screen.queryByText("No items yet.")).not.toBeInTheDocument();
  });
});

describe("CollectionCard", () => {
  it("collapses, expands and removes with a labelled action", () => {
    const onRemove = vi.fn();
    render(
      <CollectionCard
        title="Authorization"
        meta={<span aria-hidden>Bearer</span>}
        removeLabel="Remove Authorization"
        onRemove={onRemove}
      >
        <p>Secret name field</p>
      </CollectionCard>,
    );
    expect(screen.getByText("Bearer")).toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Authorization" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Secret name field")).not.toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Secret name field")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Secret name field")).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove Authorization" }),
    );
    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it("can start expanded", () => {
    render(
      <CollectionCard
        title="Get order"
        removeLabel="Remove Get order"
        onRemove={() => {}}
        defaultOpen
      >
        <p>Path field</p>
      </CollectionCard>,
    );
    expect(screen.getByText("Path field")).toBeInTheDocument();
  });

  it("shows optional reorder buttons named after the item", () => {
    const onMove = vi.fn();
    render(
      <>
        <CollectionCard
          title="First"
          removeLabel="Remove First"
          onRemove={() => {}}
          order={{ name: "First", index: 0, count: 2, onMove }}
        >
          <p>One</p>
        </CollectionCard>
        <CollectionCard
          title="Second"
          removeLabel="Remove Second"
          onRemove={() => {}}
          order={{ name: "Second", index: 1, count: 2, onMove }}
        >
          <p>Two</p>
        </CollectionCard>
      </>,
    );
    expect(
      screen.getByRole("button", { name: "Move First up" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move First down" }));
    expect(onMove).toHaveBeenLastCalledWith(0, 1);
    expect(
      screen.getByRole("button", { name: "Move Second down" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move Second up" }));
    expect(onMove).toHaveBeenLastCalledWith(1, 0);
  });
});
