"use client";

import { Alert, Anchor, Stack, Text } from "@mantine/core";
import { IconAlertCircle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { issueRows, type Issues, type PathLabelOptions } from "../_lib/issues";

/** Stable element id for the wrapper around a field path. */
export function fieldAnchorId(path: string, prefix = ""): string {
  return `${prefix}field-${path.replace(/[^A-Za-z0-9_-]+/g, "-")}`;
}

const FOCUSABLE =
  'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusableIn(element: Element): HTMLElement | undefined {
  if (element instanceof HTMLElement && element.matches(FOCUSABLE)) {
    return element;
  }
  const child = element.querySelector<HTMLElement>(FOCUSABLE);
  if (child) return child;
  if (element instanceof HTMLElement) {
    if (!element.hasAttribute("tabindex")) {
      element.setAttribute("tabindex", "-1");
    }
    return element;
  }
  return undefined;
}

/**
 * Focus the first invalid field by its anchor id, walking up to parent path
 * anchors when a collection item itself has no dedicated field wrapper.
 */
export function focusFirstInvalid(
  issues: Issues,
  root: ParentNode = document,
  prefix = "",
): string | undefined {
  const [path] = Object.keys(issues);
  if (!path) return undefined;
  const segments = path.split(".");
  const candidates = [
    path,
    ...segments
      .slice(0, -1)
      .map((_, index) => segments.slice(0, index + 1).join("."))
      .reverse(),
  ];

  for (const candidate of candidates) {
    const element = root.querySelector(
      `[id="${fieldAnchorId(candidate, prefix)}"]`,
    );
    if (!element) continue;
    const target = focusableIn(element);
    if (!target) continue;
    target.focus();
    element.scrollIntoView?.({ block: "center" });
    return path;
  }
  return undefined;
}

/** Top-of-form issue list with readable field labels and field anchors. */
export function FieldIssueSummary({
  issues,
  labels,
  id = "field-issues",
  anchorPrefix = "",
  onSelect,
}: {
  issues: Issues;
  labels?: PathLabelOptions;
  id?: string;
  anchorPrefix?: string;
  onSelect?: (path: string) => void;
}) {
  const t = useTranslations("Components");
  if (Object.keys(issues).length === 0) return null;
  const rows = issueRows(issues, labels);

  return (
    <Alert
      id={id}
      color="red"
      variant="light"
      icon={<IconAlertCircle size={18} aria-hidden />}
      title={t("issues.title")}
      role="alert"
      tabIndex={-1}
    >
      <Stack
        gap={4}
        component="ul"
        style={{ margin: 0, paddingInlineStart: 18 }}
      >
        {rows.map((row) => (
          <Text key={row.path} size="sm" component="li">
            <Anchor
              href={`#${fieldAnchorId(row.path, anchorPrefix)}`}
              onClick={() => onSelect?.(row.path)}
            >
              {row.label}
            </Anchor>
            {": "}
            {row.message}
          </Text>
        ))}
      </Stack>
    </Alert>
  );
}
