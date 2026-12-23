"use client";

import {
  Alert,
  Anchor,
  Badge,
  Button,
  Group,
  List,
  Select,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import type { AgentPreview } from "@xone/contracts/agent-preview";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";

/** How often a preview on screen is checked against the server again. */
export const RECHECK_MS = 30_000;

const COLORS = {
  available: "green",
  needs_setup: "yellow",
  denied: "red",
} as const;
const WRAP = { overflowWrap: "anywhere" } as const;

type Props = {
  agentID: string;
  /** The saved draft revision the editor holds. */
  revision: number | undefined;
  /** True while the editor has unsaved changes. */
  dirty: boolean;
  /** Only maintainers and admins may read a draft. */
  allowed: boolean;
};

/** What a run of the saved draft would use. */
export function AgentPreviewPanel({ agentID, allowed, ...props }: Props) {
  const t = useTranslations("Agents.preview");
  if (!allowed)
    return (
      <FormSection id="preview" title={t("title")}>
        <Text size="sm">{t("notAllowed")}</Text>
      </FormSection>
    );
  // A new revision starts over, so nothing read for an earlier one stays on screen.
  return (
    <Preview
      key={`${agentID}:${props.revision}`}
      agentID={agentID}
      {...props}
    />
  );
}

type Simulation = {
  region?: string;
  role?: "admin" | "contributor";
  inputs?: string;
};

type State = {
  preview?: AgentPreview.Info;
  checkedAt?: Date;
  checking: boolean;
  error?: string;
  /** A dependency's identity differs from the one shown before. */
  changed?: boolean;
};

function Preview({ agentID, revision, dirty }: Omit<Props, "allowed">) {
  const t = useTranslations("Agents.preview");
  const format = useFormatter();
  const [state, setState] = useState<State>({ checking: true });
  // What routing is previewed with; the text fields apply when the button is pressed.
  const [fields, setFields] = useState<Simulation>({});
  const [applied, setApplied] = useState<Simulation>({});
  const latest = useRef(0);

  const check = useCallback(() => {
    const request = ++latest.current;
    setState((last) => ({ ...last, checking: true }));
    client.agent.preview(agentID, applied).then(
      (preview) => {
        if (request !== latest.current) return;
        setState((last) => ({
          preview,
          checkedAt: new Date(),
          checking: false,
          changed:
            last.changed ||
            (last.preview !== undefined &&
              last.preview.fingerprint !== preview.fingerprint),
        }));
      },
      (cause: unknown) => {
        if (request !== latest.current) return;
        setState((last) => ({
          ...last,
          checking: false,
          error: errorMessage(cause),
        }));
      },
    );
  }, [agentID, applied]);

  useEffect(() => {
    // Unsaved changes are not previewed: saving is what refreshes it.
    if (dirty) return;
    const recheck = () => {
      if (document.visibilityState === "visible") check();
    };
    const first = setTimeout(check, 0);
    const timer = setInterval(recheck, RECHECK_MS);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    return () => {
      latest.current += 1;
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
    };
  }, [dirty, check]);

  const { preview, error, checking } = state;
  const outdated = dirty
    ? t("outdatedEdits")
    : preview && preview.revision !== revision
      ? t("outdatedRevision", { revision: preview.revision })
      : preview && error
        ? t("outdatedFailed", { error })
        : undefined;
  const status = outdated
    ? "outdated"
    : checking
      ? "checking"
      : preview
        ? "current"
        : "failed";

  return (
    <FormSection
      id="preview"
      title={t("title")}
      description={t("description")}
      actions={
        <Button
          type="button"
          variant="default"
          size="xs"
          disabled={dirty}
          onClick={() => {
            setState((last) => ({ ...last, changed: false }));
            check();
          }}
        >
          {t("checkAgain")}
        </Button>
      }
    >
      <Group gap="xs" role="status" aria-live="polite">
        <Badge
          variant="light"
          color={
            status === "current"
              ? "green"
              : status === "checking"
                ? "gray"
                : "yellow"
          }
        >
          {t(`freshness.${status}`)}
        </Badge>
        {preview && (
          <Text size="sm">
            {t("revision", { revision: preview.revision })}
            {state.checkedAt &&
              ` · ${t("checkedAt", { time: format.dateTime(state.checkedAt, { timeStyle: "medium" }) })}`}
          </Text>
        )}
      </Group>
      {outdated && <Alert color="yellow">{outdated}</Alert>}
      {!outdated && state.changed && (
        <Alert color="blue" title={t("changedTitle")}>
          {t("changedHint")}
        </Alert>
      )}
      {!preview && error && (
        <Alert color="red" title={t("failedTitle")} role="alert">
          {error}
        </Alert>
      )}
      {preview &&
        (preview.route ||
          preview.problems.some(
            (problem) => problem.path[0] === "routing",
          )) && (
          <Section title={t("routing.title")}>
            {preview.route && (
              <Text size="sm">
                {preview.route.rule === null
                  ? t("routing.default")
                  : t("routing.matched", { rule: preview.route.rule })}
                {preview.route.profile
                  ? ` · ${t("routing.profile", { profile: preview.route.profile })}`
                  : ""}
                {` · ${short(preview.route.revision)}`}
              </Text>
            )}
            <Group align="flex-end" gap="xs">
              <TextInput
                label={t("routing.region")}
                value={fields.region ?? ""}
                onChange={(event) =>
                  setFields({
                    ...fields,
                    region: event.currentTarget.value || undefined,
                  })
                }
              />
              <Select
                label={t("routing.role")}
                data={["admin", "contributor"]}
                value={fields.role ?? null}
                onChange={(value) =>
                  setFields({
                    ...fields,
                    role: (value ?? undefined) as Simulation["role"],
                  })
                }
                clearable
              />
              <TextInput
                label={t("routing.inputs")}
                placeholder='{"topic":"travel"}'
                value={fields.inputs ?? ""}
                onChange={(event) =>
                  setFields({
                    ...fields,
                    inputs: event.currentTarget.value || undefined,
                  })
                }
              />
              <Button
                type="button"
                variant="default"
                disabled={dirty}
                onClick={() => {
                  setState((last) => ({ checking: last.checking }));
                  setApplied(fields);
                }}
              >
                {t("routing.apply")}
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              {t("routing.note")}
            </Text>
          </Section>
        )}
      {preview && <Contents preview={preview} />}
    </FormSection>
  );
}

function Mark({ status }: { status: AgentPreview.Status }) {
  const t = useTranslations("Agents.preview");
  return (
    <Badge variant="light" size="sm" color={COLORS[status]}>
      {t(`status.${status}`)}
    </Badge>
  );
}

function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <Stack gap={6}>
      <Title order={3} size="h5">
        {title}
      </Title>
      {children}
    </Stack>
  );
}

/** A short identity of one version of a dependency. */
const short = (hash: string) => hash.slice(0, 8);

function Contents({ preview }: { preview: AgentPreview.Info }) {
  const t = useTranslations("Agents.preview");
  const { model, limits, context } = preview;
  return (
    <Stack gap="md" style={WRAP}>
      {preview.state === "blocked" && (
        <Alert color="red" title={t("blockedTitle")}>
          <List size="sm">
            {preview.problems.map((problem, index) => (
              <List.Item key={index}>
                {problem.path.join(".")}: {problem.message}
              </List.Item>
            ))}
          </List>
          <Group gap="md" mt="xs">
            <Anchor component={Link} href="/toolboxes" size="sm">
              {t("openToolboxes")}
            </Anchor>
            <Anchor component={Link} href="/connections" size="sm">
              {t("openConnections")}
            </Anchor>
          </Group>
        </Alert>
      )}
      {preview.hidden.map((kind) => (
        <Alert key={kind} color="gray" title={t("hiddenTitle")}>
          {t(`hidden.${kind}`)}
        </Alert>
      ))}
      {model && (
        <Section title={t("model")}>
          <Group gap="xs">
            <Text size="sm">
              {model.provider
                ? `${model.provider.name} · ${model.id}`
                : model.id}
            </Text>
            <Mark status={model.status} />
          </Group>
          {model.fallbacks.map((fallback, index) => (
            <Group key={index} gap="xs">
              <Text size="sm">{t("fallback", { model: fallback.model })}</Text>
              <Mark status={fallback.status} />
            </Group>
          ))}
        </Section>
      )}
      {preview.state === "ready" && (
        <Section title={t("tools")}>
          <Tools tools={preview.tools} />
          {preview.builtins.length > 0 && (
            <Text size="sm">
              {t("builtins")}{" "}
              {preview.builtins
                .map(
                  (entry) =>
                    `${entry.name} (${t(`approval.${entry.approval}`)})`,
                )
                .join(", ")}
            </Text>
          )}
        </Section>
      )}
      {preview.parts.length > 0 && (
        <Section title={t("parts")}>
          {preview.parts.map((part) => (
            <Group key={part.id} gap="xs">
              <Text size="sm">
                {t(`kind.${part.kind}`)}: {part.name} ·{" "}
                {t("version", { version: part.version })}
                {part.label ? ` (${part.label})` : ""} · {short(part.hash)}
              </Text>
              <Mark status={part.status} />
            </Group>
          ))}
        </Section>
      )}
      <Bases knowledge={preview.knowledge} />
      {preview.children.map((child) => (
        <Section
          key={`${child.parentID}:${child.agentID}`}
          title={t("child", { name: child.name })}
        >
          <Group gap="xs">
            <Text size="sm">
              {t("version", { version: child.version })} · {short(child.hash)} ·{" "}
              {child.model}
            </Text>
            <Mark status={child.status} />
          </Group>
          <Tools tools={child.tools} />
          <Bases knowledge={child.knowledge} />
        </Section>
      ))}
      {limits && (
        <Section title={t("limits")}>
          <Text size="sm">{t("maxSteps", { value: limits.maxSteps })}</Text>
          {limits.maxTokens !== undefined && (
            <Text size="sm">{t("maxTokens", { value: limits.maxTokens })}</Text>
          )}
          {limits.maxCost !== undefined && (
            <Text size="sm">{t("maxCost", { value: limits.maxCost })}</Text>
          )}
          {limits.completionTokens !== undefined && (
            <Text size="sm">
              {t("completionTokens", { value: limits.completionTokens })}
            </Text>
          )}
        </Section>
      )}
      {context && (
        <Section title={t("context")}>
          <Text size="sm">
            {t("contextEstimate", {
              total: context.totalTokens,
              prompt: context.promptTokens,
              tools: context.toolTokens,
            })}
          </Text>
          {context.windowTokens !== undefined && (
            <Text size="sm">
              {t("contextWindow", { value: context.windowTokens })}
            </Text>
          )}
          {context.compactionTriggerTokens !== undefined && (
            <Text size="sm">
              {t("compaction", { value: context.compactionTriggerTokens })}
            </Text>
          )}
          <Text size="xs" c="dimmed">
            {t("contextNote")}
          </Text>
        </Section>
      )}
    </Stack>
  );
}

function Bases({ knowledge }: { knowledge: AgentPreview.Knowledge[] }) {
  const t = useTranslations("Agents.preview");
  if (!knowledge.length) return null;
  return (
    <Section title={t("knowledge")}>
      {knowledge.map((base) => (
        <Group key={base.id} gap="xs">
          <Text size="sm">{base.name}</Text>
          <Mark status={base.status} />
        </Group>
      ))}
    </Section>
  );
}

function Tools({ tools }: { tools: AgentPreview.Tool[] }) {
  const t = useTranslations("Agents.preview");
  if (!tools.length) return <Text size="sm">{t("noTools")}</Text>;
  return (
    <List listStyleType="none" spacing="sm">
      {tools.map((tool) => (
        <List.Item key={tool.name}>
          <Stack gap={4}>
            <Group gap="xs">
              <Text size="sm" fw={500}>
                {tool.name}
              </Text>
              <Mark status={tool.status} />
              <StatusBadge kind="permission" value={tool.approval} />
              {tool.risk && <StatusBadge kind="risk" value={tool.risk} />}
              {tool.deferred && (
                <Badge variant="outline" size="sm">
                  {t("deferred")}
                </Badge>
              )}
            </Group>
            <Text size="xs" c="dimmed">
              <Anchor
                component={Link}
                href={`/toolboxes/${tool.toolboxID}`}
                size="xs"
              >
                {tool.toolboxName}
              </Anchor>{" "}
              · {t("version", { version: tool.toolboxVersion })} ·{" "}
              {tool.operationID} · {t(`effect.${tool.effect}`)} ·{" "}
              {short(tool.definitionHash)}
              {tool.conditional ? ` · ${t("conditional")}` : ""}
            </Text>
            {tool.requires.map((need) => (
              <Text
                key={need.kind === "connection" ? need.authSchemeID : need.name}
                size="xs"
              >
                {need.kind === "connection"
                  ? t("connection", {
                      scheme: need.authSchemeID,
                      mode: t(`mode.${need.mode}`),
                      state: t(`state.${need.state}`),
                    })
                  : t("secret", {
                      name: need.name,
                      state: t(`state.${need.state}`),
                    })}{" "}
                {need.kind === "connection" && need.state !== "connected" && (
                  <Anchor component={Link} href="/connections" size="xs">
                    {t("openConnections")}
                  </Anchor>
                )}
              </Text>
            ))}
          </Stack>
        </List.Item>
      ))}
    </List>
  );
}
