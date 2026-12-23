import { fireEvent, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "../testing/render";
import {
  RunWrites,
  type RunWriteFinding,
  type RunWriteValue,
} from "./run-writes";

const unknown: RunWriteValue = {
  id: "eff_1",
  tool: "tickets_create",
  arguments: '{"amount":42}',
  state: "unknown",
};

/** The site's record of the run's writes, which takes one finding for each. */
function records(...writes: RunWriteValue[]) {
  let stored = writes;
  return {
    load: vi.fn(async () => stored),
    review: vi.fn(async (id: string, finding: RunWriteFinding) => {
      const write = stored.find((item) => item.id === id)!;
      if (write.reconciliation) throw new Error("Not waiting for a review");
      stored = stored.map((item) =>
        item.id === id
          ? { ...item, reconciliation: { ...finding, source: "person" } }
          : item,
      );
    }),
  };
}

it("reads nothing for a run without unconfirmed writes", () => {
  const site = records(unknown);
  render(<RunWrites revision="" load={site.load} onReview={site.review} />);
  expect(site.load).not.toHaveBeenCalled();
  expect(screen.queryByText("Actions to check")).not.toBeInTheDocument();
});

it("records that a write happened only with a reference, then shows it", async () => {
  const site = records(unknown, { ...unknown, id: "eff_2", state: "failed" });
  render(
    <RunWrites revision="eff_1" load={site.load} onReview={site.review} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "It happened" }));
  const save = screen.getByRole("button", { name: "Record that it happened" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Reference/), {
    target: { value: " T-7 " },
  });
  fireEvent.change(screen.getByLabelText(/Link/), {
    target: { value: "https://tickets.example/T-7" },
  });
  fireEvent.click(save);
  expect(await screen.findByRole("link", { name: "T-7" })).toHaveAttribute(
    "href",
    "https://tickets.example/T-7",
  );
  expect(site.review).toHaveBeenCalledExactlyOnceWith("eff_1", {
    outcome: "applied",
    reference: "T-7",
    url: "https://tickets.example/T-7",
  });
  await waitFor(() =>
    expect(screen.getByRole("group", { name: "tickets_create" })).toHaveFocus(),
  );
});

it("asks before recording that a write did not happen", async () => {
  const site = records(unknown);
  render(
    <RunWrites revision="eff_1" load={site.load} onReview={site.review} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "It did not happen" }),
  );
  expect(site.review).not.toHaveBeenCalled();
  expect(screen.getByText(/may then send the same action/)).toBeVisible();
  fireEvent.click(
    screen.getByRole("button", { name: "Record that it did not happen" }),
  );
  expect(
    await screen.findByText("A person confirmed this did not happen."),
  ).toBeVisible();
  expect(site.review).toHaveBeenCalledExactlyOnceWith("eff_1", {
    outcome: "not_applied",
  });
});

it("shows the stored finding when someone else recorded one first", async () => {
  const site = records(unknown);
  render(
    <RunWrites revision="eff_1" load={site.load} onReview={site.review} />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "It did not happen" }),
  );
  await site.review("eff_1", { outcome: "applied", reference: "T-9" });
  fireEvent.click(
    screen.getByRole("button", { name: "Record that it did not happen" }),
  );
  expect(await screen.findByText(/T-9/)).toBeVisible();
  expect(screen.queryByRole("alert", { name: /Not waiting/ })).toBeNull();
});

it("says so when the records cannot be read, and tries again", async () => {
  const load = vi
    .fn(async () => [unknown])
    .mockRejectedValueOnce(new Error("offline"));
  render(
    <RunWrites revision="eff_1" load={load} onReview={async () => undefined} />,
  );
  fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
  expect(
    await screen.findByRole("button", { name: "It happened" }),
  ).toBeVisible();
});
