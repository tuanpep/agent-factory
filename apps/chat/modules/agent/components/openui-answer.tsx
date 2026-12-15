"use client";

import { Card, Stack, Table, Text, Title } from "@mantine/core";
import {
  createLibrary,
  createParser,
  defineComponent,
  Renderer,
} from "@openuidev/react-lang";
import type { ReactNode } from "react";
import { z } from "zod/v4";

const summaryProps = z.strictObject({
  title: z.string().min(1),
  summary: z.string().min(1),
  rows: z
    .array(
      z.strictObject({
        check: z.string().min(1),
        status: z.enum(["Ready", "In review"]),
      }),
    )
    .min(1)
    .refine(
      (rows) => new Set(rows.map(({ check }) => check)).size === rows.length,
    ),
});

const SummaryCard = defineComponent({
  name: "SummaryCard",
  description: "A summary with a read-only table of readiness checks.",
  props: summaryProps,
  component: ({ props }) => (
    <Card withBorder>
      <Stack gap="sm">
        <Title order={3}>{props.title}</Title>
        <Text>{props.summary}</Text>
        <Table>
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">Check</Table.Th>
              <Table.Th scope="col">Status</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {props.rows.map(({ check, status }) => (
              <Table.Tr key={check}>
                <Table.Td>{check}</Table.Td>
                <Table.Td>{status}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Stack>
    </Card>
  ),
});

const library = createLibrary({
  components: [SummaryCard],
  root: "SummaryCard",
});
const parser = createParser(library.toJSONSchema(), library.root);
const sample = `root = SummaryCard("Launch readiness", "One of two checks is ready.", [{check: "Documentation", status: "Ready"}, {check: "Accessibility", status: "In review"}])`;

function isValidSample(response: string) {
  try {
    const {
      root,
      rootExpression,
      meta,
      stateDeclarations,
      queryStatements,
      mutationStatements,
    } = parser.parse(response);
    return (
      root !== null &&
      root.typeName === SummaryCard.name &&
      !rootExpression &&
      !root.partial &&
      root.hasDynamicProps === false &&
      !meta.incomplete &&
      meta.unresolved.length === 0 &&
      meta.errors.length === 0 &&
      meta.statementCount === 1 &&
      Object.keys(stateDeclarations).length === 0 &&
      queryStatements.length === 0 &&
      mutationStatements.length === 0 &&
      summaryProps.safeParse(root.props).success
    );
  } catch {
    return false;
  }
}

export function OpenUIAnswer({
  malformed,
  fallback,
}: {
  malformed: boolean;
  fallback: ReactNode;
}) {
  const response = malformed ? sample.slice(0, -1) : sample;
  return isValidSample(response) ? (
    <Renderer library={library} response={response} />
  ) : (
    fallback
  );
}
