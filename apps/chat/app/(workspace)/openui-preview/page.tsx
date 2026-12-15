import { Container, SimpleGrid, Stack, Text, Title } from "@mantine/core";
import { notFound } from "next/navigation";

export default async function Page() {
  if (process.env.NODE_ENV !== "development") notFound();

  const { OpenUIPreview } =
    await import("@/modules/agent/components/openui-preview");

  return (
    <Container component="main" lang="en" size="lg" py="xl">
      <Stack gap="xl">
        <div>
          <Title order={1}>OpenUI preview</Title>
          <Text c="dimmed">Development only. Static, read-only samples.</Text>
        </div>
        <SimpleGrid cols={{ base: 1, md: 2 }} spacing="xl">
          <Stack component="section" aria-labelledby="preview-markdown">
            <Title order={2} id="preview-markdown">
              Markdown
            </Title>
            <OpenUIPreview sample="markdown" />
          </Stack>
          <Stack component="section" aria-labelledby="preview-openui">
            <Title order={2} id="preview-openui">
              OpenUI Lang
            </Title>
            <OpenUIPreview sample="openui" />
          </Stack>
        </SimpleGrid>
        <Stack component="section" aria-labelledby="preview-malformed">
          <Title order={2} id="preview-malformed">
            Malformed OpenUI Lang
          </Title>
          <OpenUIPreview sample="malformed" />
        </Stack>
      </Stack>
    </Container>
  );
}
