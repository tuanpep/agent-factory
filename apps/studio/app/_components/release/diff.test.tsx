import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { ReleaseDiff } from "./diff";

const load = () => Promise.resolve({ rows: [] });

describe("ReleaseDiff", () => {
  it("opens on the newest version against the one before", () => {
    const spy = vi.fn(load);
    render(<ReleaseDiff cacheKey="pair" versions={[1, 2, 3]} load={spy} />);

    expect(spy).toHaveBeenCalledWith(2, 3);
  });

  it("offers nothing to compare when there is only one version", () => {
    const spy = vi.fn(load);
    render(<ReleaseDiff cacheKey="single" versions={[1]} load={spy} />);

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });
});
