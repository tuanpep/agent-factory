export * as ConnectionMigration from "./migration"

/**
 * Connection persistence lives with secrets: plain metadata/fingerprint plus keyring ciphertext columns for OAuth
 * client secrets and tokens. `CREATE TABLE IF NOT EXISTS` so any affected store applying it is order-independent.
 */
export const schema = `
  CREATE TABLE IF NOT EXISTS toolbox_connection (
    id                          TEXT COLLATE "C" PRIMARY KEY,
    toolbox_id                  TEXT COLLATE "C" NOT NULL,
    auth_scheme_id              TEXT NOT NULL,
    scope                       TEXT NOT NULL CHECK (scope IN ('personal', 'shared')),
    status                      TEXT NOT NULL CHECK (status IN ('needs_authorization', 'authorized')),
    owner_id                    TEXT COLLATE "C",
    secret_owner_id             TEXT COLLATE "C",
    env_fallback                BOOLEAN NOT NULL DEFAULT false,
    secret_name                 TEXT,
    client_id                   TEXT,
    client_secret_key_id        TEXT,
    client_secret_alg           TEXT,
    client_secret_nonce         TEXT,
    client_secret_ciphertext    TEXT,
    access_token_key_id         TEXT,
    access_token_alg            TEXT,
    access_token_nonce          TEXT,
    access_token_ciphertext     TEXT,
    refresh_token_key_id        TEXT,
    refresh_token_alg           TEXT,
    refresh_token_nonce         TEXT,
    refresh_token_ciphertext    TEXT,
    scopes                      JSON NOT NULL,
    token_expires_at            TIMESTAMPTZ,
    fingerprint                 JSON NOT NULL,
    disabled                    BOOLEAN NOT NULL DEFAULT false,
    revision                    INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at                  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    updated_at                  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    CHECK (scope = 'shared' OR owner_id IS NOT NULL)
  );
  CREATE INDEX IF NOT EXISTS toolbox_connection_toolbox
    ON toolbox_connection (toolbox_id, auth_scheme_id);
  CREATE INDEX IF NOT EXISTS toolbox_connection_owner
    ON toolbox_connection (owner_id) WHERE owner_id IS NOT NULL;`

/**
 * Convert each legacy source `credentials[]` entry into an auth scheme and a shared connection owned by the
 * version owner with the same secret name. Legacy phase 4 credentials keep their exact behaviour: hosts are
 * normalized the way `HttpOperation` did at authoring time, `Authorization` + `Bearer `/`Basic ` prefixes become
 * `bearer`/`basic` schemes so the prefix is still sent, and every other credential becomes an `apiKey` header
 * scheme. Rewritten version specs get their canonical hash recomputed (and migrated reviews follow) so drafts can
 * still be submitted and approved. Idempotent: once credentials are cleared a second run (for example from another
 * store's migration scope) changes nothing.
 */
export const migrateLegacyCredentials = `
  CREATE OR REPLACE FUNCTION xone_canonical_json(value jsonb) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT AS $fn$
    SELECT CASE jsonb_typeof(value)
      WHEN 'array' THEN '[' || coalesce((
        SELECT string_agg(xone_canonical_json(item), ',' ORDER BY ord)
        FROM jsonb_array_elements(value) WITH ORDINALITY AS entries(item, ord)
      ), '') || ']'
      WHEN 'object' THEN '{' || coalesce((
        SELECT string_agg(to_jsonb(key)::text || ':' || xone_canonical_json(val), ',' ORDER BY key COLLATE "C")
        FROM jsonb_each(value) AS entries(key, val)
      ), '') || '}'
      ELSE value::text
    END
  $fn$;
  DO $$
  DECLARE
    version_row        RECORD;
    spec_json          JSONB;
    source_elem        JSONB;
    sources_out        JSONB;
    credential_elem    JSONB;
    auth_json          JSONB;
    schemes            JSONB;
    scheme             JSONB;
    scheme_id          TEXT;
    candidate          TEXT;
    used               TEXT[];
    suffix             INTEGER;
    hash_input         TEXT;
    digest             TEXT;
    spec_hash          TEXT;
    connection_id      TEXT;
    host               TEXT;
    transport          TEXT;
    header_name        TEXT;
    prefix_value       TEXT;
    auth_type          TEXT;
    fingerprint_json   JSONB;
  BEGIN
    IF to_regclass('toolbox_version') IS NULL OR to_regclass('toolbox_connection') IS NULL THEN
      RETURN;
    END IF;

    FOR version_row IN
      SELECT id, version, spec::text AS spec, owner_id, env_fallback
      FROM toolbox_version
      ORDER BY id, version
    LOOP
      spec_json := version_row.spec::jsonb;
      IF spec_json->'sources' IS NULL OR jsonb_typeof(spec_json->'sources') <> 'array' THEN
        CONTINUE;
      END IF;
      IF NOT EXISTS (
        SELECT 1
        FROM jsonb_array_elements(spec_json->'sources') AS source_item
        WHERE source_item->>'type' = 'api'
          AND CASE
            WHEN jsonb_typeof(coalesce(source_item->'credentials', '[]'::jsonb)) = 'array'
              THEN jsonb_array_length(coalesce(source_item->'credentials', '[]'::jsonb)) > 0
            ELSE false
          END
      ) THEN
        CONTINUE;
      END IF;

      auth_json := CASE
        WHEN spec_json->'auth' IS NULL OR jsonb_typeof(spec_json->'auth') <> 'array' THEN '[]'::jsonb
        ELSE spec_json->'auth'
      END;
      used := ARRAY(
        SELECT scheme_item->>'id'
        FROM jsonb_array_elements(auth_json) AS scheme_item
        WHERE scheme_item ? 'id'
      );
      schemes := '[]'::jsonb;
      sources_out := '[]'::jsonb;

      FOR source_elem IN SELECT value FROM jsonb_array_elements(spec_json->'sources')
      LOOP
        IF source_elem->>'type' = 'api' THEN
          FOR credential_elem IN
            SELECT value FROM jsonb_array_elements(coalesce(source_elem->'credentials', '[]'::jsonb))
          LOOP
            host := lower(coalesce(credential_elem->>'host', ''));
            host := regexp_replace(host, '\\.$', '');
            IF host <> '' AND left(host, 1) <> '[' AND (length(host) - length(replace(host, ':', ''))) >= 2 THEN
              host := '[' || host || ']';
            END IF;
            transport := CASE WHEN credential_elem->>'scheme' = 'http' THEN 'http' ELSE 'https' END;
            header_name := coalesce(credential_elem->>'header', '');
            prefix_value := coalesce(credential_elem->>'prefix', '');
            IF lower(header_name) = 'authorization' AND lower(prefix_value) IN ('bearer', 'bearer ') THEN
              auth_type := 'bearer';
            ELSIF lower(header_name) = 'authorization' AND lower(prefix_value) IN ('basic', 'basic ') THEN
              auth_type := 'basic';
            ELSE
              auth_type := 'apiKey';
            END IF;
            hash_input := concat_ws(':',
              auth_type,
              coalesce(credential_elem->>'secret', ''),
              header_name,
              prefix_value,
              host,
              transport,
              coalesce(version_row.owner_id, ''),
              version_row.env_fallback::text
            );
            candidate := 'credential_' || substr(md5(hash_input), 1, 16);
            scheme_id := candidate;
            suffix := 2;
            WHILE scheme_id = ANY(used) LOOP
              scheme_id := candidate || '_' || suffix;
              suffix := suffix + 1;
            END LOOP;
            used := array_append(used, scheme_id);

            IF auth_type = 'apiKey' THEN
              scheme := jsonb_build_object(
                'id', scheme_id,
                'type', 'apiKey',
                'in', 'header',
                'name', header_name,
                'hosts', jsonb_build_array(host),
                'scheme', transport
              );
            ELSE
              scheme := jsonb_build_object(
                'id', scheme_id,
                'type', auth_type,
                'hosts', jsonb_build_array(host),
                'scheme', transport
              );
            END IF;
            schemes := schemes || jsonb_build_array(scheme);

            IF NOT EXISTS (
              SELECT 1 FROM toolbox_connection
              WHERE toolbox_id = version_row.id
                AND auth_scheme_id = scheme_id
                AND scope = 'shared'
            ) THEN
              digest := md5(version_row.id || ':' || scheme_id);
              connection_id := 'con_' ||
                substr(digest, 1, 8) || '-' ||
                substr(digest, 9, 4) || '-7' || substr(digest, 14, 3) || '-' ||
                substr('89ab', ((('x' || substr(digest, 17, 1))::bit(4)::int) % 4) + 1, 1) ||
                substr(digest, 18, 3) || '-' ||
                substr(digest, 21, 12);
              fingerprint_json := jsonb_build_object(
                'toolboxID', version_row.id,
                'authSchemeID', scheme_id,
                'type', auth_type,
                'hosts', jsonb_build_array(host),
                'scheme', transport,
                'flow', NULL,
                'authorizationUrl', NULL,
                'tokenUrl', NULL,
                'scopes', '[]'::jsonb,
                'clientRegistrationID', NULL
              );
              INSERT INTO toolbox_connection (
                id, toolbox_id, auth_scheme_id, scope, status, owner_id, secret_owner_id, env_fallback,
                secret_name, scopes, fingerprint, disabled, created_at, updated_at
              ) VALUES (
                connection_id, version_row.id, scheme_id, 'shared', 'authorized', NULL,
                version_row.owner_id, version_row.env_fallback,
                credential_elem->>'secret', '[]'::json, fingerprint_json::text::json, false,
                clock_timestamp(), clock_timestamp()
              );
            END IF;
          END LOOP;
          source_elem := jsonb_set(source_elem, '{credentials}', '[]'::jsonb);
        END IF;
        sources_out := sources_out || jsonb_build_array(source_elem);
      END LOOP;

      IF jsonb_array_length(schemes) > 0 THEN
        spec_json := jsonb_set(spec_json, '{sources}', sources_out, true);
        spec_json := jsonb_set(spec_json, '{auth}', auth_json || schemes, true);
        spec_hash := encode(sha256(convert_to(xone_canonical_json(spec_json), 'UTF8')), 'hex');
        UPDATE toolbox_version
        SET spec = spec_json::text::json, hash = spec_hash
        WHERE id = version_row.id AND version = version_row.version;
        IF to_regclass('toolbox_review') IS NOT NULL THEN
          EXECUTE 'UPDATE toolbox_review SET hash = $1 WHERE toolbox_id = $2 AND version = $3'
            USING spec_hash, version_row.id, version_row.version;
        END IF;
      END IF;
    END LOOP;
  END $$;
  DROP FUNCTION IF EXISTS xone_canonical_json(jsonb);`
