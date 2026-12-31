import { screen, waitFor, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";

import { render } from "../testing/render";
import { RunApproval } from "./run-approval";
import { RunQuestion } from "./run-question";

/** A run whose prompts leave as they are answered, as the run's events make them. */
function Run() {
  const [asked, setAsked] = useState(true);
  const [approval, setApproval] = useState(true);
  return (
    <div role="group" aria-label="Run" tabIndex={-1} data-run-focus>
      {asked && (
        <RunQuestion
          agentName="desk"
          question="Proceed?"
          choices={["Yes"]}
          onAnswer={async () => setAsked(false)}
        />
      )}
      {approval && (
        <RunApproval
          tool="write_file"
          agentName="desk"
          resources={["note.txt"]}
          arguments="{}"
          onReply={async () => setApproval(false)}
        />
      )}
      <input aria-label="Elsewhere" />
    </div>
  );
}

it("moves focus to the next prompt, then to the run, after an answer", async () => {
  render(<Run />);

  const yes = screen.getByRole("button", { name: "Yes" });
  yes.focus();
  fireEvent.click(yes);
  await waitFor(() =>
    expect(
      screen.getByRole("group", { name: "Approval needed" }),
    ).toHaveFocus(),
  );

  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  fireEvent.click(screen.getByRole("button", { name: "Send rejection" }));
  (document.activeElement as HTMLElement).blur();
  await waitFor(() =>
    expect(screen.getByRole("group", { name: "Run" })).toHaveFocus(),
  );
});

it("never takes focus the person moved somewhere else", async () => {
  render(<Run />);
  const yes = screen.getByRole("button", { name: "Yes" });
  fireEvent.click(yes);
  screen.getByLabelText("Elsewhere").focus();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(screen.getByLabelText("Elsewhere")).toHaveFocus();
});
