import { Suspense } from "react";

import { ItemPage } from "@/modules/registry/item-page";

/** `new` as the ID creates one. */
export default function Page({ params }: PageProps<"/registry/[id]">) {
  return (
    <Suspense>
      {params.then(({ id }) => (
        <ItemPage key={id} id={id} />
      ))}
    </Suspense>
  );
}
