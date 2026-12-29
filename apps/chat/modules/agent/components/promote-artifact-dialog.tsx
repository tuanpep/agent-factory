"use client";

import {
  Alert,
  Button,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
} from "@mantine/core";
import type { Artifact } from "@xone/contracts/artifact";
import type { Knowledge } from "@xone/contracts/knowledge";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { mayBuild } from "@/lib/workspace-scope";
import { client } from "@/modules/auth/client";

import { errorMessage } from "../lib/format";

/** Saves one run artifact into a knowledge base the signed-in user manages. */
export function PromoteArtifactDialog({
  artifact,
  onClose,
}: {
  artifact: Artifact.Info | null;
  onClose: () => void;
}) {
  const t = useTranslations("Agent");
  const [bases, setBases] = useState<Knowledge.Info[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    if (!artifact) return;
    let cancelled = false;
    Promise.all([client.knowledge.list(), client.auth.me()])
      .then(([found, me]) => {
        if (cancelled) return;
        setBases(
          mayBuild(me)
            ? found.filter(
                (base) => me.role === "admin" || base.ownerID === me.id,
              )
            : [],
        );
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [artifact]);

  async function promote(base: Knowledge.Info) {
    if (!artifact) return;
    setPending(base.id);
    setError(null);
    try {
      const document = await client.knowledge.promote(base.id, {
        artifactID: artifact.id,
      });
      setSaved(document.name);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(null);
    }
  }

  return (
    <Modal
      opened={artifact !== null}
      onClose={onClose}
      title={t("promoteTitle")}
      centered
    >
      {artifact && (
        <Stack gap="sm">
          <Text size="sm">
            {t("promoteHint", { filename: artifact.filename })}
          </Text>
          {loadFailed && (
            <Alert color="red" role="alert">
              {t("promoteLoadFailed")}
            </Alert>
          )}
          {!bases && !loadFailed && (
            <Group gap="xs">
              <Loader size="sm" />
              <Text size="sm">{t("promoteLoading")}</Text>
            </Group>
          )}
          {bases?.length === 0 && (
            <Text size="sm" c="dimmed">
              {t("promoteEmpty")}
            </Text>
          )}
          {saved && (
            <Alert color="green" role="status">
              {t("promoteSaved", { name: saved })}
            </Alert>
          )}
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          {bases && !saved && (
            <Stack gap="xs">
              {bases.map((base) => (
                <Button
                  key={base.id}
                  variant="default"
                  fullWidth
                  loading={pending === base.id}
                  disabled={pending !== null}
                  onClick={() => void promote(base)}
                >
                  {base.name}
                </Button>
              ))}
            </Stack>
          )}
          {(saved || loadFailed) && (
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>
                {t("promoteClose")}
              </Button>
            </Group>
          )}
        </Stack>
      )}
    </Modal>
  );
}
