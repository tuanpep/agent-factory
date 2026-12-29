"use client";

import { Badge, Button, Group, Stack, Text, Title } from "@mantine/core";
import type { OAuthSignIn } from "@xone/contracts/oauth-sign-in";
import { useFormatter, useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { client } from "@/app/_lib/client";
import { errorMessage, isNotFound } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { ConfirmModal } from "./confirm-modal";
import { FormSection } from "./form-section";
import { LoadState } from "./load-state";

/** The apps with access to one account over MCP. Without `userID` they are the signed-in person's. */
export function ConnectedApps({ userID }: { userID?: string }) {
  const t = useTranslations("ConnectedApps");
  const load = useCallback(() => client.oauth.grants(userID), [userID]);
  const { data, error, reload } = useResource(
    `oauth.grants:${userID ?? "me"}`,
    load,
  );
  const [removing, setRemoving] = useState<OAuthSignIn.Grant>();

  async function remove(grant: OAuthSignIn.Grant) {
    await client.oauth.removeGrant(grant.id).catch((cause: unknown) => {
      // Already gone is what was asked for.
      if (!isNotFound(cause)) throw cause;
    });
    reload();
  }

  return (
    <FormSection
      id="connected-apps"
      title={t("title")}
      description={t(userID ? "userDescription" : "description")}
    >
      {!data ? (
        <LoadState
          error={error === undefined ? undefined : errorMessage(error)}
          onRetry={reload}
        />
      ) : data.length === 0 ? (
        <Text size="sm" c="dimmed">
          {t("empty")}
        </Text>
      ) : (
        Array.from(Map.groupBy(data, (grant) => grant.clientID)).map(
          ([clientID, grants]) => (
            <App
              key={clientID}
              clientID={clientID}
              grants={grants}
              onRemove={setRemoving}
            />
          ),
        )
      )}
      <ConfirmModal
        opened={removing !== undefined}
        onClose={() => setRemoving(undefined)}
        onConfirm={() => (removing ? remove(removing) : undefined)}
        title={t("remove")}
        confirmLabel={t("remove")}
      >
        <Text size="sm">
          {t("confirm", { name: removing?.clientName ?? "" })}
        </Text>
      </ConfirmModal>
    </FormSection>
  );
}

/** One app and each time it was connected, such as from two devices. */
function App({
  clientID,
  grants,
  onRemove,
}: {
  clientID: string;
  grants: OAuthSignIn.Grant[];
  onRemove: (grant: OAuthSignIn.Grant) => void;
}) {
  const t = useTranslations("ConnectedApps");
  const format = useFormatter();
  const latest = grants.at(-1)!;
  const time = (value: string) =>
    format.dateTime(new Date(value), {
      dateStyle: "medium",
      timeStyle: "short",
    });
  return (
    <Stack gap="xs">
      <Stack gap={4}>
        <Title order={3} size="h5" style={{ overflowWrap: "anywhere" }}>
          <bdi>{latest.clientName}</bdi>
        </Title>
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {URL.canParse(clientID)
            ? t("describedBy", { host: new URL(clientID).host })
            : t("addedByAdmin")}
          {" · "}
          {t("returnsTo", { host: latest.redirectHost })}
          {" · "}
          {t("unverified")}
        </Text>
      </Stack>
      {grants.map((grant) => (
        <Group
          key={grant.id}
          justify="space-between"
          align="center"
          gap="sm"
          wrap="wrap"
        >
          <Stack gap={4}>
            <Text size="sm">
              {t("created", { time: time(grant.createdAt) })}
            </Text>
            <Text size="sm">
              {grant.lastUsedAt
                ? t("lastUsed", { time: time(grant.lastUsedAt) })
                : t("neverUsed")}
            </Text>
            {grant.approvals && (
              <Badge variant="light" color="yellow" w="fit-content">
                {t("approvals")}
              </Badge>
            )}
          </Stack>
          <Button
            variant="subtle"
            color="red"
            aria-label={t("removeNamed", {
              name: grant.clientName,
              time: time(grant.createdAt),
            })}
            onClick={() => onRemove(grant)}
          >
            {t("remove")}
          </Button>
        </Group>
      ))}
    </Stack>
  );
}
