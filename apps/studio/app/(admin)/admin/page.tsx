import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { Workspace } from "@xone/contracts/workspace";

import { adminHome } from "@/app/_lib/admin-access";
import { xoneServerUrl } from "@/app/env";

/** Sends each Admin visitor to the first page they may open. */
export default async function Page() {
  const cookie = (await cookies())
    .getAll()
    .map((item) => `${item.name}=${item.value}`)
    .join("; ");
  const response = await fetch(`${xoneServerUrl}/api/auth/me`, {
    headers: { cookie },
    cache: "no-store",
  });
  if (!response.ok) redirect("/login?next=/admin");
  const user = Workspace.Me.parse(await response.json());
  redirect(adminHome(user));
}
