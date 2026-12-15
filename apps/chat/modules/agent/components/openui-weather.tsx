"use client";

import { Card, Stack, Table, Text, Title } from "@mantine/core";
import {
  createLibrary,
  createParser,
  defineComponent,
  Renderer,
} from "@openuidev/react-lang";
import { Weather } from "@xone/contracts/weather";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

function ForecastCard({ forecast }: { forecast: Weather.Forecast }) {
  const t = useTranslations("Agent.weather");
  const format = useFormatter();
  const { location, timezone, current, days } = forecast;
  const measure = (value: number | undefined, unit: string) =>
    value === undefined
      ? t("unavailable")
      : `${format.number(value, { maximumFractionDigits: 1 })} ${unit}`;
  // The provider already returns dates and times local to the forecast's location.
  const date = (value: string) =>
    format.dateTime(new Date(`${value}T00:00Z`), {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
    });

  return (
    <Card
      component="section"
      aria-label={t("forecast", { location })}
      withBorder
      padding="sm"
    >
      <Stack gap="sm">
        <Title order={3} size="h4" style={{ overflowWrap: "anywhere" }}>
          {location}
        </Title>
        <div>
          <Text size="lg" fw={600}>
            {t("temperature", { value: measure(current.temperature, "°C") })}
          </Text>
          <Text size="sm">
            {t("feelsLike", { value: measure(current.apparent, "°C") })}
          </Text>
          <Text size="sm">
            {t("wind", { value: measure(current.wind, "km/h") })}
          </Text>
          <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
            <time dateTime={current.time}>
              {date(current.time.slice(0, 10))} {current.time.slice(11)}
            </time>
            {` · ${timezone}`}
          </Text>
        </div>
        <Table
          aria-label={t("days")}
          fz="xs"
          horizontalSpacing="xs"
          verticalSpacing="xs"
        >
          <Table.Thead>
            <Table.Tr>
              <Table.Th scope="col">{t("date")}</Table.Th>
              <Table.Th scope="col">{t("high")}</Table.Th>
              <Table.Th scope="col">{t("low")}</Table.Th>
              <Table.Th scope="col">{t("precipitation")}</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {days.map((day) => (
              <Table.Tr key={day.date}>
                <Table.Th scope="row">
                  <time dateTime={day.date}>{date(day.date)}</time>
                </Table.Th>
                <Table.Td>{measure(day.high, "°C")}</Table.Td>
                <Table.Td>{measure(day.low, "°C")}</Table.Td>
                <Table.Td>{measure(day.probability, "%")}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
        <Text size="xs" c="dimmed">
          {t("source")}
        </Text>
      </Stack>
    </Card>
  );
}

const card = defineComponent({
  name: Weather.COMPONENT,
  description: "Current weather and three local forecast days for one place.",
  props: Weather.Props,
  component: ({ props }) => <ForecastCard forecast={props.forecast} />,
});
const library = createLibrary({ components: [card], root: Weather.COMPONENT });
const parser = createParser(library.toJSONSchema(), library.root);

function valid(document: string) {
  try {
    const {
      root,
      rootExpression,
      meta,
      stateDeclarations,
      queryStatements,
      mutationStatements,
    } = parser.parse(document);
    if (
      !root ||
      root.typeName !== Weather.COMPONENT ||
      rootExpression ||
      root.partial ||
      root.hasDynamicProps ||
      meta.incomplete ||
      meta.unresolved.length ||
      meta.errors.length ||
      meta.statementCount !== 1 ||
      Object.keys(stateDeclarations).length ||
      queryStatements.length ||
      mutationStatements.length
    )
      return false;

    const parsed = Weather.Props.safeParse(root.props);
    // Accept only the static program emitted by the producer, not parser recovery or alternate syntax.
    return (
      parsed.success &&
      Weather.presentation(parsed.data.forecast).document === document
    );
  } catch {
    return false;
  }
}

export function OpenUIWeather({
  document,
  fallback,
}: {
  document: string;
  fallback: ReactNode;
}) {
  return valid(document) ? (
    <Renderer
      library={library}
      response={document}
      publishObservability={false}
    />
  ) : (
    fallback
  );
}
