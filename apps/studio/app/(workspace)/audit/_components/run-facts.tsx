import { SimpleGrid, Text } from "@mantine/core";
import type { ReactNode } from "react";

import classes from "./runs-page.module.css";

/** Named facts of a run as a description list. */
export function RunFacts({ facts }: { facts: [string, ReactNode][] }) {
  return (
    <SimpleGrid component="dl" cols={{ base: 1, sm: 2, lg: 3 }} m={0}>
      {facts.map(([label, value]) => (
        <div key={label}>
          <Text component="dt" c="dimmed" size="xs">
            {label}
          </Text>
          <Text
            component="dd"
            size="sm"
            fw={600}
            m={0}
            className={classes.fact}
          >
            {value}
          </Text>
        </div>
      ))}
    </SimpleGrid>
  );
}
