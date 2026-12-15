"use client";

import { ActionIcon, Box, Group, Stack, Tooltip } from "@mantine/core";
import { IconArrowDown } from "@tabler/icons-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import classes from "./workspace.module.css";

export function Transcript({
  children,
  label,
  jumpLabel,
  empty,
}: {
  children: ReactNode;
  label: string;
  jumpLabel: string;
  empty: boolean;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const atLatest = useRef(true);
  const scrolledTo = useRef(0);
  const [showJump, setShowJump] = useState(false);

  function scrollToLatest() {
    const node = viewport.current;
    if (!node) return;
    node.scrollTop = node.scrollHeight;
    atLatest.current = true;
    setShowJump(false);
    node.focus();
  }

  useEffect(() => {
    const node = viewport.current;
    const thread = content.current;
    if (!node || !thread) return;

    const observer = new ResizeObserver(() => {
      if (atLatest.current) node.scrollTop = node.scrollHeight;
    });
    observer.observe(thread);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <Box className={classes.transcript}>
      <Box
        ref={viewport}
        className={classes.scroll}
        component="section"
        aria-label={label}
        tabIndex={0}
        onScroll={(event) => {
          const node = event.currentTarget;
          // Only scrolling up leaves the latest text. A tall block can also arrive before this event does.
          const movedUp = node.scrollTop < scrolledTo.current;
          scrolledTo.current = node.scrollTop;
          atLatest.current =
            (atLatest.current && !movedUp) ||
            node.scrollHeight - node.clientHeight - node.scrollTop < 48;
          setShowJump(!atLatest.current);
        }}
      >
        <Stack
          ref={content}
          className={`${classes.thread} ${empty ? classes.welcome : ""}`}
          gap="xl"
        >
          {children}
        </Stack>
      </Box>
      {showJump && (
        <Group justify="center" className={classes.jump}>
          <Tooltip label={jumpLabel}>
            <ActionIcon
              variant="default"
              size="lg"
              radius="xl"
              aria-label={jumpLabel}
              onClick={scrollToLatest}
            >
              <IconArrowDown size={18} aria-hidden />
            </ActionIcon>
          </Tooltip>
        </Group>
      )}
    </Box>
  );
}
