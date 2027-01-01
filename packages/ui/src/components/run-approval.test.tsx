import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../testing/render";
import { RunApproval } from "./run-approval";

const ask = {
  tool: "write_file",
  agentName: "assistant",
  resources: ["report.md"],
  arguments: '{"filename":"report.md"}',
};

describe("RunApproval", () => {
  it("shows what is asked and offers no control without a reply handler", () => {
    render(<RunApproval {...ask} />);
    expect(
      screen.getByRole("group", { name: "Approval needed" }),
    ).toHaveTextContent("run write_file on report.md");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });

  it("allows once with no message, rule or edit", () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    render(<RunApproval {...ask} onReply={onReply} />);
    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(onReply).toHaveBeenCalledWith(
      "once",
      undefined,
      undefined,
      undefined,
    );
  });

  it("sends edited arguments, and refuses ones that are not JSON", async () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    render(<RunApproval {...ask} onReply={onReply} />);
    fireEvent.click(screen.getByRole("button", { name: "Change this" }));
    const field = screen.getByRole("textbox", { name: "Edit arguments" });

    fireEvent.change(field, { target: { value: "{broken" } });
    fireEvent.click(screen.getByRole("button", { name: "Check edited call" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("valid JSON");
    expect(onReply).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: '{"filename":"other.md"}' } });
    fireEvent.click(screen.getByRole("button", { name: "Check edited call" }));
    expect(onReply).toHaveBeenCalledWith("once", undefined, undefined, {
      arguments: '{"filename":"other.md"}',
    });
  });

  it("sends an instruction as a rejection when the values stay the same", () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    render(<RunApproval {...ask} onReply={onReply} />);
    fireEvent.click(screen.getByRole("button", { name: "Change this" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Instruction" }), {
      target: { value: "Write notes.md instead" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send change" }));
    expect(onReply).toHaveBeenCalledWith(
      "reject",
      "Write notes.md instead",
      undefined,
      undefined,
    );
  });

  it("does not offer a lasting permission for an edit, which is asked about again", () => {
    render(<RunApproval {...ask} onReply={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Change this" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit arguments" }), {
      target: { value: '{"filename":"other.md"}' },
    });
    expect(
      screen.getByRole("button", { name: "Allow for this run", hidden: true }),
    ).toBeDisabled();
  });

  it("keeps the end-user prompt to the decision and the values it depends on", () => {
    const onReply = vi.fn().mockResolvedValue(undefined);
    render(
      <RunApproval
        tool="write_file"
        agentName="assistant"
        resources={["note.md"]}
        arguments={'{"filename":"note.md","content":"# Note"}'}
        simple
        onReply={onReply}
      />,
    );
    const prompt = screen.getByRole("group", { name: "Approval needed" });
    expect(prompt).toHaveTextContent("run write_file on note.md");
    expect(prompt).toHaveTextContent("# Note");
    expect(prompt).not.toHaveTextContent("filename");
    expect(screen.getByRole("button", { name: "Change this" })).toBeTruthy();
    expect(screen.queryByText("Details and permission options")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Feedback" }), {
      target: { value: "Use notes.md" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send rejection" }));
    expect(onReply).toHaveBeenCalledWith(
      "reject",
      "Use notes.md",
      undefined,
      undefined,
    );
  });

  it("says that an edited call was not sent, and takes the focus its old prompt lost", () => {
    render(<RunApproval {...ask} edited onReply={vi.fn()} />);
    const prompt = screen.getByRole("group", { name: "Approval needed" });
    expect(prompt).toHaveTextContent("Nothing has been sent yet");
    expect(prompt).toHaveFocus();
  });
});
