import { screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { render } from "../testing/render";
import { TaskListView } from "./task-list";
import { useTaskList } from "./use-task-list";

it("shows model text as written, with each status and the taint note", () => {
  const { container } = render(
    <TaskListView
      list={{
        objective: "<img src=x>",
        items: [{ text: "[link](http://example.test)", status: "dropped" }],
        tainted: true,
      }}
    />,
  );
  expect(screen.getByText("<img src=x>")).toBeInTheDocument();
  expect(screen.getByText("[link](http://example.test)")).toBeInTheDocument();
  expect(screen.getByText("Dropped")).toBeInTheDocument();
  expect(
    screen.getByText("Untrusted input reached this list."),
  ).toBeInTheDocument();
  expect(container.querySelector("img, a")).toBeNull();
});

const load = vi.fn(async () => ({ revision: 3, name: "stored" }));

function Latest({ revision }: { revision: number }) {
  const { list } = useTaskList({
    sessionID: "ses_1",
    load,
    live: { revision, name: "live" },
  });
  return <p>{`${list?.name} ${list?.revision}`}</p>;
}

it("takes the higher revision of the stored and the live list", async () => {
  const view = render(<Latest revision={2} />);
  await waitFor(() => expect(screen.getByText("stored 3")).toBeInTheDocument());
  view.rerender(<Latest revision={4} />);
  expect(screen.getByText("live 4")).toBeInTheDocument();
});
