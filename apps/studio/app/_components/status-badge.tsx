"use client";

import { Badge, type MantineColor } from "@mantine/core";
import { useTranslations } from "next-intl";

export type ReadinessStatus = "ready" | "broken";
export type ToolboxReviewStatus =
  "pending" | "approved" | "rejected" | "superseded";
export type McpReviewStatus = "approved" | "changed" | "pending";
export type RiskStatus = "read" | "write" | "destructive";
export type PermissionStatus = "allow" | "ask" | "deny";
export type EnabledStatus = "enabled" | "disabled";
export type ProjectionStatus =
  "published" | "unpublished" | "matches" | "different";

export type StatusBadgeProps =
  | { kind: "readiness"; value: ReadinessStatus }
  | { kind: "toolboxReview"; value: ToolboxReviewStatus }
  | { kind: "mcpReview"; value: McpReviewStatus }
  | { kind: "risk"; value: RiskStatus }
  | { kind: "permission"; value: PermissionStatus }
  | { kind: "enabled"; value: EnabledStatus }
  | { kind: "projection"; value: ProjectionStatus };

const COLORS: Record<StatusBadgeProps["kind"], Record<string, MantineColor>> = {
  readiness: { ready: "green", broken: "red" },
  toolboxReview: {
    pending: "yellow",
    approved: "green",
    rejected: "red",
    superseded: "gray",
  },
  mcpReview: { approved: "green", changed: "yellow", pending: "orange" },
  risk: { read: "blue", write: "orange", destructive: "red" },
  permission: { allow: "green", ask: "yellow", deny: "red" },
  enabled: { enabled: "green", disabled: "gray" },
  projection: {
    published: "green",
    unpublished: "gray",
    matches: "green",
    different: "yellow",
  },
};

/** One place for readiness, review, risk, permission and projection badges: text plus colour. */
export function StatusBadge({ kind, value }: StatusBadgeProps) {
  const t = useTranslations("Components.status");
  const color = COLORS[kind][value];

  return (
    <Badge
      variant="light"
      color={color}
      size="sm"
      data-status-kind={kind}
      data-status-value={value}
      data-status-color={color}
    >
      {t(`${kind}.${value}`)}
    </Badge>
  );
}
