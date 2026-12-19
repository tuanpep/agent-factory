import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { render } from "@/test/render";
import Loading from "./loading";

it("shows a shell-safe skeleton while a workspace route loads", () => {
  render(<Loading />);

  expect(screen.getByRole("status", { name: "Loading" })).toBeInTheDocument();
});
