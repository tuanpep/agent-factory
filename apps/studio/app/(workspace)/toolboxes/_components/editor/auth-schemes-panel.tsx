"use client";

import {
  Badge,
  Box,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  TextInput,
} from "@mantine/core";
import { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { CollectionCard } from "@/app/_components/collection-card";
import { CollectionEditor } from "@/app/_components/collection-editor";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import type { Issues } from "@/app/_lib/issues";
import { emptyAuthScheme, type AuthSchemeDraft } from "../../_lib/toolbox-form";

function AuthSchemeCard({
  scheme,
  index,
  issues,
  readOnly,
  onUpdate,
  onRemove,
}: {
  scheme: AuthSchemeDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  onUpdate: (patch: Partial<AuthSchemeDraft>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Toolboxes");
  const at = `auth.${index}`;
  const title =
    scheme.id.trim() || t("authSchemes.untitled", { count: index + 1 });

  return (
    <Box id={fieldAnchorId(at)} w="100%">
      <CollectionCard
        title={title}
        meta={
          <Badge variant="light" color="teal" size="sm">
            {t(`authSchemes.types.${scheme.type}`)}
          </Badge>
        }
        removeLabel={t("authSchemes.remove", { name: title })}
        onRemove={onRemove}
        removeDisabled={readOnly}
        defaultOpen
      >
        <Stack gap="sm" style={{ flex: 1, minWidth: 0 }}>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              id={fieldAnchorId(`${at}.id`)}
              label={t("authSchemes.id")}
              description={t("authSchemes.idHint")}
              value={scheme.id}
              onChange={(event) => onUpdate({ id: event.currentTarget.value })}
              error={issues[`${at}.id`]}
              required
              readOnly={readOnly}
              autoComplete="off"
            />
            <Select
              id={fieldAnchorId(`${at}.type`)}
              label={t("authSchemes.type")}
              data={Toolbox.AuthType.options.map((value) => ({
                value,
                label: t(`authSchemes.types.${value}`),
              }))}
              value={scheme.type}
              onChange={(value) => {
                if (value) onUpdate({ type: Toolbox.AuthType.parse(value) });
              }}
              error={issues[`${at}.type`]}
              allowDeselect={false}
              disabled={readOnly}
            />
          </SimpleGrid>
          <TagsInput
            id={fieldAnchorId(`${at}.hosts`)}
            label={t("authSchemes.hosts")}
            description={t("authSchemes.hostsHint")}
            placeholder={t("authSchemes.hostsPlaceholder")}
            value={scheme.hosts}
            onChange={(hosts) => onUpdate({ hosts })}
            error={issues[`${at}.hosts`] ?? issues[`${at}.hosts.0`]}
            disabled={readOnly}
            clearable
          />
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Select
              id={fieldAnchorId(`${at}.scheme`)}
              label={t("authSchemes.transport")}
              data={Toolbox.TransportScheme.options.map((value) => ({
                value,
                label: value,
              }))}
              value={scheme.scheme}
              onChange={(value) => {
                if (value)
                  onUpdate({
                    scheme: Toolbox.TransportScheme.parse(value),
                  });
              }}
              error={issues[`${at}.scheme`]}
              description={t("authSchemes.transportHint")}
              allowDeselect={false}
              disabled={readOnly}
            />
            {scheme.type === "apiKey" && (
              <Select
                id={fieldAnchorId(`${at}.in`)}
                label={t("authSchemes.in")}
                data={[
                  { value: "header", label: t("authSchemes.inHeader") },
                  { value: "query", label: t("authSchemes.inQuery") },
                ]}
                value={scheme.in}
                onChange={(value) => {
                  if (value === "header" || value === "query")
                    onUpdate({ in: value });
                }}
                error={issues[`${at}.in`]}
                allowDeselect={false}
                disabled={readOnly}
              />
            )}
          </SimpleGrid>
          {scheme.type === "apiKey" && (
            <TextInput
              id={fieldAnchorId(`${at}.name`)}
              label={t("authSchemes.name")}
              description={t("authSchemes.nameHint")}
              placeholder={t("authSchemes.namePlaceholder")}
              value={scheme.name}
              onChange={(event) =>
                onUpdate({ name: event.currentTarget.value })
              }
              error={issues[`${at}.name`]}
              required
              readOnly={readOnly}
              autoComplete="off"
            />
          )}
          {scheme.type === "oauth2" && (
            <>
              <Select
                id={fieldAnchorId(`${at}.flow`)}
                label={t("authSchemes.flow")}
                data={Toolbox.OAuthFlow.options.map((value) => ({
                  value,
                  label: t(`authSchemes.flows.${value}`),
                }))}
                value={scheme.flow}
                onChange={(value) => {
                  if (value) onUpdate({ flow: Toolbox.OAuthFlow.parse(value) });
                }}
                error={issues[`${at}.flow`]}
                allowDeselect={false}
                disabled={readOnly}
              />
              {scheme.flow === "authorizationCode" && (
                <TextInput
                  id={fieldAnchorId(`${at}.authorizationUrl`)}
                  label={t("authSchemes.authorizationUrl")}
                  description={t("authSchemes.urlHint")}
                  placeholder={t("authSchemes.authorizationUrlPlaceholder")}
                  value={scheme.authorizationUrl}
                  onChange={(event) =>
                    onUpdate({ authorizationUrl: event.currentTarget.value })
                  }
                  error={issues[`${at}.authorizationUrl`]}
                  required
                  readOnly={readOnly}
                  autoComplete="off"
                />
              )}
              <TextInput
                id={fieldAnchorId(`${at}.tokenUrl`)}
                label={t("authSchemes.tokenUrl")}
                description={t("authSchemes.urlHint")}
                placeholder={t("authSchemes.tokenUrlPlaceholder")}
                value={scheme.tokenUrl}
                onChange={(event) =>
                  onUpdate({ tokenUrl: event.currentTarget.value })
                }
                error={issues[`${at}.tokenUrl`]}
                required
                readOnly={readOnly}
                autoComplete="off"
              />
              <TagsInput
                id={fieldAnchorId(`${at}.scopes`)}
                label={t("authSchemes.scopes")}
                description={t("authSchemes.scopesHint")}
                placeholder={t("authSchemes.scopesPlaceholder")}
                value={scheme.scopes}
                onChange={(scopes) => onUpdate({ scopes })}
                error={issues[`${at}.scopes`] ?? issues[`${at}.scopes.0`]}
                disabled={readOnly}
                clearable
              />
            </>
          )}
        </Stack>
      </CollectionCard>
    </Box>
  );
}

/** Declarative auth requirements of a toolbox version. Values live in Connections, never in the spec. */
export function AuthSchemesPanel({
  schemes,
  issues,
  readOnly,
  onChange,
}: {
  schemes: AuthSchemeDraft[];
  issues: Issues;
  readOnly: boolean;
  onChange: (schemes: AuthSchemeDraft[]) => void;
}) {
  const t = useTranslations("Toolboxes");

  function update(index: number, patch: Partial<AuthSchemeDraft>) {
    onChange(
      schemes.map((scheme, at) =>
        at === index ? { ...scheme, ...patch } : scheme,
      ),
    );
  }

  return (
    <CollectionEditor
      id="auth"
      title={t("authSchemes.title")}
      description={t("authSchemes.description")}
      isEmpty={schemes.length === 0}
      addLabel={t("authSchemes.add")}
      onAdd={() =>
        onChange([
          ...schemes,
          emptyAuthScheme(schemes.map((scheme) => scheme.id)),
        ])
      }
      addDisabled={readOnly}
      emptyTitle={t("authSchemes.emptyTitle")}
      emptyDescription={t("authSchemes.emptyDescription")}
    >
      {schemes.map((scheme, index) => (
        <AuthSchemeCard
          key={index}
          scheme={scheme}
          index={index}
          issues={issues}
          readOnly={readOnly}
          onUpdate={(patch) => update(index, patch)}
          onRemove={() => onChange(schemes.filter((_, at) => at !== index))}
        />
      ))}
    </CollectionEditor>
  );
}
