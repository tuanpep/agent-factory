import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { render } from "../testing/render";
import { RunSources } from "./run-sources";

const source = {
  knowledgeBaseID: "knb_1",
  knowledgeBaseName: "policy",
  documentID: "knd_1",
  documentName: "flights.txt",
  chunkIndex: 0,
  text: "Economy under six hours.",
};

describe("RunSources", () => {
  it("marks an unavailable source without a name, passage or download", () => {
    render(
      <RunSources
        citations={[
          {
            ...source,
            knowledgeBaseName: "",
            documentName: "",
            text: "",
            unavailable: true,
          },
        ]}
        onDownload={vi.fn()}
      />,
    );
    expect(screen.getByText(/Source unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers the passage and download of a readable source", () => {
    render(<RunSources citations={[source]} onDownload={vi.fn()} />);
    expect(screen.getByText("flights.txt")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Download flights.txt" }),
    ).toBeInTheDocument();
  });

  it("shows nothing when nothing was cited", () => {
    render(<RunSources citations={[]} onDownload={vi.fn()} />);
    expect(screen.queryByText("Sources")).not.toBeInTheDocument();
  });
});
