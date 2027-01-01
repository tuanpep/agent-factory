import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { InventoryPage } from "./inventory-page";

const create = vi.hoisted(() => vi.fn(async () => ({ id: "xag_2" })));

vi.mock("@/app/_lib/client", () => ({
  client: {
    externalAgent: {
      list: async () => [
        {
          id: "xag_1",
          name: "Ticket bot",
          tool: "Other tool",
          owner: "Ops",
          purpose: "",
          url: "https://example.test/bot",
          status: "running",
        },
      ],
      create,
    },
    agent: {
      list: async () => [
        { id: "agt_1", name: "Orders" },
        { id: "agt_2", name: "Mine" },
      ],
      records: async () => [
        { agentID: "agt_1", scope: "company", ownerID: "usr_1", purpose: "" },
        { agentID: "agt_2", scope: "personal", ownerID: "usr_1", purpose: "" },
      ],
      recordPeople: async () => [{ id: "usr_1", name: "Ada" }],
    },
  },
}));

it("lists agents built here next to those recorded elsewhere, and records one", async () => {
  render(<InventoryPage />);
  expect(
    (await screen.findByRole("link", { name: "Orders" })).getAttribute("href"),
  ).toBe("/agents/agt_1");
  expect(
    screen.getByRole("link", { name: "Ticket bot" }).getAttribute("rel"),
  ).toBe("noreferrer noopener");
  expect(screen.queryByText("Mine")).toBeNull();
  expect(screen.getByText("Ada")).toBeDefined();

  fireEvent.click(screen.getByRole("button", { name: "Record an agent" }));
  fireEvent.change(await screen.findByRole("textbox", { name: /Name/ }), {
    target: { value: "Payroll helper" },
  });
  fireEvent.change(screen.getByRole("textbox", { name: /Runs in/ }), {
    target: { value: "Other tool" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Payroll helper", tool: "Other tool" }),
    ),
  );
});
