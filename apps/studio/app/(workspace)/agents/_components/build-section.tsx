"use client";

import {
  Anchor,
  Badge,
  Box,
  Collapse,
  Group,
  NativeSelect,
  Stack,
  Text,
  UnstyledButton,
} from "@mantine/core";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import type { ReactNode } from "react";

import classes from "./build-section.module.css";

export type BuildLink = { id: string; label: string; count?: number };

export const buildSectionID = (id: string) => `build-${id}`;

function jump(id: string) {
  document.getElementById(buildSectionID(id))?.scrollIntoView?.();
}

/** Section links beside the form, or one select in their place on a phone. */
export function BuildNav({
  label,
  links,
  onSelect,
}: {
  label: string;
  links: BuildLink[];
  onSelect: (id: string) => void;
}) {
  const select = (id: string) => {
    onSelect(id);
    jump(id);
  };
  return (
    <>
      <NativeSelect
        hiddenFrom="sm"
        aria-label={label}
        data={[
          { value: "", label, disabled: true },
          ...links.map((link) => ({
            value: link.id,
            label: link.count ? `${link.label} (${link.count})` : link.label,
          })),
        ]}
        value=""
        onChange={(event) => select(event.currentTarget.value)}
      />
      <Box component="nav" aria-label={label} className={classes.nav}>
        {links.map((link) => (
          <Anchor
            key={link.id}
            href={`#${buildSectionID(link.id)}`}
            c="inherit"
            underline="never"
            onClick={() => onSelect(link.id)}
          >
            <Group justify="space-between" gap={4} wrap="nowrap">
              <span>{link.label}</span>
              {link.count ? (
                <Badge size="sm" variant="light" color="red">
                  {link.count}
                </Badge>
              ) : null}
            </Group>
          </Anchor>
        ))}
      </Box>
    </>
  );
}

/**
 * One part of the agent. With `summary` it is optional: it starts closed behind a one-line row. The content stays
 * mounted either way, so nothing typed or picked is lost.
 */
export function BuildSection({
  id,
  title,
  summary,
  opened = true,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  summary?: string;
  opened?: boolean;
  onToggle?: () => void;
  children: ReactNode;
}) {
  const optional = summary !== undefined;
  const Chevron = opened ? IconChevronDown : IconChevronRight;
  return (
    <Box
      id={buildSectionID(id)}
      className={classes.section}
      data-optional={optional || undefined}
    >
      {optional && (
        <UnstyledButton
          type="button"
          className={classes.toggle}
          aria-expanded={opened}
          onClick={onToggle}
        >
          <Chevron size={16} aria-hidden />
          <Text component="span" fw={600}>
            {title}
          </Text>
          <Text component="span" size="sm" c="dimmed">
            · {summary}
          </Text>
        </UnstyledButton>
      )}
      <Collapse
        expanded={!optional || opened}
        transitionDuration={0}
        keepMounted
        keepMountedMode="display-none"
      >
        <Stack gap="lg" className={classes.body}>
          {children}
        </Stack>
      </Collapse>
    </Box>
  );
}
