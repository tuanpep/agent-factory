import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { render } from "@/test/render";
import { PromptEditor } from "./prompt-editor";

function Fixture() {
  const [value, setValue] = useState("Initial prompt");
  return (
    <PromptEditor
      id="prompt"
      label="Prompt"
      value={value}
      onChange={setValue}
    />
  );
}

it("previews Markdown and keeps the source in the form draft", async () => {
  render(<Fixture />);
  const inline = screen.getByRole("textbox");
  fireEvent.click(screen.getByRole("button", { name: /full-screen/ }));
  const modal = await screen.findByRole("dialog");
  // The modal mounts at zero opacity and fades in a frame later.
  await waitFor(() => expect(modal).toBeVisible());
  const dialog = within(modal);
  const editor = dialog.getByRole("textbox");
  expect(editor).toHaveValue("Initial prompt");
  const source = "# Rules\n\n- **Always** ask\n\n![image](https://example.org)";
  fireEvent.change(editor, { target: { value: source } });
  fireEvent.click(dialog.getByText("Preview"));
  expect(dialog.getByRole("heading", { name: "Rules" })).toBeVisible();
  expect(dialog.queryByRole("img")).toBeNull();
  fireEvent.click(dialog.getByText("Edit Markdown"));
  expect(dialog.getByRole("textbox")).toHaveValue(source);
  fireEvent.click(dialog.getByRole("button", { name: "Return to form" }));
  expect(inline).toHaveValue(source);
});
