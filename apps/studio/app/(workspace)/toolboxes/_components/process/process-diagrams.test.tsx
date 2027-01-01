import { screen } from "@testing-library/react";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import { render } from "@/test/render";
import { ProcessDiagrams } from "./process-diagrams";

it("draws the steps in order with nothing to edit", () => {
  render(
    <ProcessDiagrams
      composites={[
        Toolbox.Composite.parse({
          name: "rebook",
          title: "Rebook a trip",
          description: "Change a booking.",
          steps: [
            {
              id: "load",
              operation: "getBooking",
              input: { id: { input: "$.id" } },
            },
            {
              id: "change",
              operation: "changeBooking",
              successCriteria: [{ status: "2xx" }],
            },
          ],
        }),
      ]}
    />,
  );
  const items = screen.getAllByRole("listitem");
  expect(items.map((item) => item.textContent)).toEqual([
    expect.stringContaining("getBooking"),
    expect.stringContaining("changeBooking"),
  ]);
  expect(screen.getByText("1 check")).toBeDefined();
  expect(screen.queryByRole("button")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});
