import { Memory } from "@xone/contracts/memory";

/** Applies a recall patch, omitting unset budget and the fully default recall object. */
export function withRecall(
  settings: Memory.Settings,
  patch: { budgetChars?: number | string; mode?: Memory.RecallMode },
): Memory.Settings {
  const current = settings.recall ?? Memory.DEFAULT_RECALL;
  const budget =
    patch.budgetChars === undefined
      ? current.budgetChars
      : patch.budgetChars === ""
        ? undefined
        : typeof patch.budgetChars === "number"
          ? patch.budgetChars
          : current.budgetChars;
  const mode = patch.mode ?? current.mode;
  if (budget === undefined && mode === Memory.DEFAULT_RECALL.mode) {
    const { recall: _, ...rest } = settings;
    return rest;
  }
  return {
    ...settings,
    recall: {
      mode,
      ...(budget === undefined ? {} : { budgetChars: budget }),
    },
  };
}

/** Reads the extraction settings, filling defaults before applying a patch. */
export function withExtraction(
  settings: Memory.Settings,
  patch: Partial<Memory.Extraction>,
): Memory.Settings {
  const current = settings.extraction ?? Memory.DEFAULT_EXTRACTION;
  return {
    ...settings,
    extraction: { ...current, ...patch },
  };
}

/** Adds one blank extraction topic with the given number in its label placeholder. */
export function blankTopic(): Memory.Topic {
  return { label: "", instructions: "", kind: "fact" };
}

/** Replaces one extraction topic by index, returning the same list when out of range. */
export function updateTopic(
  topics: readonly Memory.Topic[],
  index: number,
  patch: Partial<Memory.Topic>,
): Memory.Topic[] {
  return topics.map((topic, current) =>
    current === index ? { ...topic, ...patch } : topic,
  );
}

/** Removes one extraction topic by index. */
export function removeTopic(
  topics: readonly Memory.Topic[],
  index: number,
): Memory.Topic[] {
  return topics.filter((_, current) => current !== index);
}
