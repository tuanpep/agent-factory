"use client";

import { Box, Group, Skeleton, Stack, VisuallyHidden } from "@mantine/core";
import { useTranslations } from "next-intl";

import classes from "./workspace.module.css";

const NAV_ROWS = [0, 1, 2];
const SIDEBAR_ROWS = [0, 1, 2, 3, 4, 5];
const TURN_ROWS = [0, 1];

/** Matches the workspace shell while the chat screen and its data load. */
export function WorkspaceSkeleton() {
  const t = useTranslations("Agent");

  return (
    <Box
      className={`${classes.workspace} ${classes["with-sidebar"]}`}
      aria-busy="true"
    >
      <VisuallyHidden role="status">{t("loadingChat")}</VisuallyHidden>
      <SidebarSkeleton />
      <Box className={classes["workspace-body"]}>
        <Box
          component="main"
          id="main-content"
          className={`${classes.chat} ${classes.home}`}
        >
          <Group
            className={classes["chat-header"]}
            gap="xs"
            wrap="nowrap"
            aria-hidden
          >
            <Skeleton height={16} width={160} radius="sm" />
          </Group>
          <Box className={classes.transcript} aria-hidden>
            <Box className={classes.scroll}>
              <Stack className={classes.thread} gap="xl">
                {TURN_ROWS.map((turn) => (
                  <TurnSkeleton key={turn} />
                ))}
              </Stack>
            </Box>
          </Box>
          <Box className={classes.footer} aria-hidden>
            <Box className={classes.composer}>
              <Box px="sm" py="xs">
                <Skeleton height={16} width="40%" radius="sm" />
              </Box>
              <Group justify="flex-end" gap={0} px="sm" pb="xs">
                <Skeleton circle height={36} width={36} />
              </Group>
            </Box>
          </Box>
        </Box>
      </Box>
    </Box>
  );
}

function SidebarSkeleton() {
  return (
    <Box
      component="aside"
      className={classes.sidebar}
      display={{ base: "none", sm: "flex" }}
      aria-hidden
    >
      <Group
        className={classes["sidebar-header"]}
        justify="flex-end"
        wrap="nowrap"
      >
        <Skeleton height={32} width={32} radius="sm" />
      </Group>
      <Stack className={classes.history} gap={0}>
        <Box className={classes["nav-group"]}>
          <Stack gap={8} px="sm" py="xs">
            {NAV_ROWS.map((row) => (
              <Group key={row} gap="xs" wrap="nowrap">
                <Skeleton circle height={18} width={18} />
                <Skeleton height={12} radius="sm" style={{ flex: 1 }} />
              </Group>
            ))}
          </Stack>
        </Box>
        <Stack className={classes["history-list"]} gap="sm">
          <Skeleton height={10} width="28%" radius="sm" mx="sm" />
          {SIDEBAR_ROWS.map((row) => (
            <Group key={row} gap="xs" wrap="nowrap">
              <Skeleton circle height={22} width={22} />
              <Skeleton height={12} radius="sm" style={{ flex: 1 }} />
            </Group>
          ))}
        </Stack>
        <Box className={classes["nav-footer"]}>
          <Group gap="xs" wrap="nowrap">
            <Skeleton circle height={18} width={18} />
            <Skeleton height={12} radius="sm" style={{ flex: 1 }} />
          </Group>
        </Box>
      </Stack>
    </Box>
  );
}

export function TurnSkeleton() {
  return (
    <Stack gap="md" aria-hidden>
      <Stack gap={4} align="flex-end">
        <Skeleton height={42} width="46%" radius="lg" />
      </Stack>
      <Stack gap="sm">
        <Group gap="sm" wrap="nowrap">
          <Skeleton circle height={22} width={22} />
          <Skeleton height={12} width="5.5rem" radius="sm" />
        </Group>
        <Stack gap={8}>
          <Skeleton height={14} radius="sm" />
          <Skeleton height={14} width="86%" radius="sm" />
          <Skeleton height={14} width="64%" radius="sm" />
        </Stack>
      </Stack>
    </Stack>
  );
}
