import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import { processDiagram } from "./process-diagram";

it("keeps the step order and says where every value comes from", () => {
  const diagram = processDiagram(
    Toolbox.Composite.parse({
      name: "rebook",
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
          input: {
            fare: { step: "load", output: "$.fare" },
            seen: { step: "load", status: true },
            notify: { const: true },
          },
          successCriteria: [{ status: "2xx" }],
        },
      ],
    }),
  );
  expect(diagram.title).toBe("rebook");
  expect(diagram.steps.map((step) => step.id)).toEqual(["load", "change"]);
  expect(diagram.steps[1]!.checks).toBe(1);
  expect(diagram.steps[1]!.links.map((entry) => entry.from)).toEqual([
    { kind: "step", step: "load", path: "$.fare" },
    { kind: "status", step: "load" },
    { kind: "const", value: "true" },
  ]);
  expect(diagram.output).toEqual([]);
});
