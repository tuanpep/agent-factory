import { Suspense } from "react";

import { AgentPage } from "@/modules/agents/agent-page";

/** `new` as the ID creates one. */
export default function Page({ params }: PageProps<"/agents/[id]">) {
  return (
    <Suspense>
      {params.then(({ id }) => (
        <AgentPage key={id} id={id} />
      ))}
    </Suspense>
  );
}
