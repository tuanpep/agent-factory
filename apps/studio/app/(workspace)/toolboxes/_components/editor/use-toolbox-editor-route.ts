"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { withQuery, writeParam } from "@/app/_lib/list-search";
import { parseToolboxTab, type ToolboxTab } from "../../_lib/tabs";

export type ToolboxEditorRoute = {
  tab: ToolboxTab;
  selectedOperation?: string;
  changeTab: (next: string) => void;
  changeOperationSelection: (value: string | undefined) => void;
};

/** URL-backed toolbox editor state: selected section tab and operation. */
export function useToolboxEditorRoute(): ToolboxEditorRoute {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const replace = (key: "tab" | "op", value: string | null) => {
    const params = new URLSearchParams(searchString);
    const query = writeParam(params, key, value);
    router.replace(withQuery(pathname, query), { scroll: false });
  };
  return {
    tab: parseToolboxTab(searchParams.get("tab")),
    selectedOperation: searchParams.get("op") ?? undefined,
    changeTab: (next) => replace("tab", next),
    changeOperationSelection: (value) => replace("op", value ?? null),
  };
}
