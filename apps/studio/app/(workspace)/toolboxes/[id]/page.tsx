import { Suspense } from "react";

import { ToolboxPage } from "@/modules/toolboxes/toolbox-page";

/** `new` as the ID creates one. */
export default function Page({ params }: PageProps<"/toolboxes/[id]">) {
  return (
    <Suspense>
      {params.then(({ id }) => (
        <ToolboxPage key={id} id={id} />
      ))}
    </Suspense>
  );
}
