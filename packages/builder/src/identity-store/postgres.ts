export * as PostgresIdentityStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Auth } from "@xone/contracts/auth"
import type { OAuthClient } from "@xone/contracts/oauth-client"
import { SQL } from "bun"
import { z } from "zod"

import type {
  Account,
  AuthEvent,
  StoredAuthEvent,
  AuthToken,
  Identity,
  OAuthCode,
  OAuthGrant,
  OAuthRequest,
  OAuthTokens,
  Passkey,
  PersonalAccessToken,
  Session,
  TokenKind,
} from "../identity-store"
import type { Store } from "../identity-store"
import { normalizeSession, oauthEvent } from "../identity-store"

const STEPS = [
  `CREATE TABLE account (
      id            TEXT COLLATE "C" PRIMARY KEY,
      email         TEXT NOT NULL,
      name          TEXT NOT NULL,
      role          TEXT NOT NULL CHECK (role IN ('admin', 'contributor')),
      password_hash TEXT NOT NULL,
      disabled      BOOLEAN NOT NULL DEFAULT false,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      updated_at    TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE UNIQUE INDEX account_email ON account (lower(email));

    CREATE TABLE auth_session (
      token_hash TEXT COLLATE "C" PRIMARY KEY,
      user_id    TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX auth_session_user ON auth_session (user_id);
    CREATE INDEX auth_session_expires ON auth_session (expires_at);`,
  `ALTER TABLE auth_session
      ADD COLUMN last_seen_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      ADD COLUMN idle_expires_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      ADD COLUMN ip TEXT,
      ADD COLUMN user_agent TEXT;
    UPDATE auth_session SET last_seen_at = created_at, idle_expires_at = expires_at;
    CREATE INDEX auth_session_idle_expires ON auth_session (idle_expires_at);`,
  `CREATE TABLE personal_access_token (
      id           TEXT COLLATE "C" PRIMARY KEY,
      user_id      TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      name         TEXT NOT NULL,
      token_hash   TEXT COLLATE "C" NOT NULL UNIQUE,
      scopes       JSONB NOT NULL,
      expires_at   TIMESTAMPTZ NOT NULL,
      created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      last_used_at TIMESTAMPTZ
    );
    CREATE INDEX personal_access_token_user ON personal_access_token (user_id);`,
  `ALTER TABLE account ALTER COLUMN password_hash DROP NOT NULL;
    CREATE TABLE auth_token (
      id         TEXT COLLATE "C" PRIMARY KEY,
      user_id    TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      kind       TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
      token_hash TEXT COLLATE "C" NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
    );
    CREATE INDEX auth_token_user ON auth_token (user_id);
    CREATE INDEX auth_token_expires ON auth_token (expires_at);`,
  `CREATE TABLE auth_identity (
      provider   TEXT COLLATE "C" NOT NULL,
      subject    TEXT COLLATE "C" NOT NULL,
      user_id    TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (provider, subject)
    );
    CREATE INDEX auth_identity_user ON auth_identity (user_id);`,
  `ALTER TABLE account
      ADD COLUMN mfa_secret TEXT,
      ADD COLUMN mfa_pending_secret TEXT,
      ADD COLUMN mfa_recovery_codes JSONB,
      ADD COLUMN mfa_last_used_step INTEGER;

    CREATE TABLE auth_event (
      id         BIGSERIAL PRIMARY KEY,
      user_id    TEXT COLLATE "C",
      type       TEXT NOT NULL,
      detail     TEXT,
      created_at TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX auth_event_user ON auth_event (user_id);`,
  `ALTER TABLE account ADD COLUMN passkeys JSONB;`,
  `ALTER TABLE account ADD COLUMN service BOOLEAN NOT NULL DEFAULT false;
    CREATE TABLE run_as_grant (
      user_id    TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      grantee_id TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
      PRIMARY KEY (user_id, grantee_id)
    );
    CREATE INDEX run_as_grant_grantee ON run_as_grant (grantee_id);`,
  `ALTER TABLE account ADD COLUMN region TEXT;`,
  `ALTER TABLE account ADD COLUMN agent_id TEXT;`,
  `CREATE TABLE oauth_grant (
      id            TEXT COLLATE "C" PRIMARY KEY,
      user_id       TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      client_id     TEXT NOT NULL,
      client_name   TEXT NOT NULL,
      redirect_host TEXT NOT NULL,
      resource      TEXT NOT NULL,
      scopes        JSONB NOT NULL,
      approvals     BOOLEAN NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL,
      expires_at    TIMESTAMPTZ NOT NULL,
      last_used_at  TIMESTAMPTZ,
      revoked_at    TIMESTAMPTZ
    );
    CREATE INDEX oauth_grant_user ON oauth_grant (user_id);
    CREATE INDEX oauth_grant_expires ON oauth_grant (expires_at);

    CREATE TABLE oauth_code (
      code_hash      TEXT COLLATE "C" PRIMARY KEY,
      user_id        TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      client_id      TEXT NOT NULL,
      client_name    TEXT NOT NULL,
      redirect_uri   TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      resource       TEXT NOT NULL,
      scopes         JSONB NOT NULL,
      approvals      BOOLEAN NOT NULL,
      created_at     TIMESTAMPTZ NOT NULL,
      expires_at     TIMESTAMPTZ NOT NULL,
      used           BOOLEAN NOT NULL DEFAULT false,
      grant_id       TEXT COLLATE "C"
    );
    CREATE INDEX oauth_code_user ON oauth_code (user_id);
    CREATE INDEX oauth_code_expires ON oauth_code (expires_at);

    CREATE TABLE oauth_token (
      token_hash TEXT COLLATE "C" PRIMARY KEY,
      grant_id   TEXT COLLATE "C" NOT NULL REFERENCES oauth_grant (id) ON DELETE CASCADE,
      kind       TEXT NOT NULL CHECK (kind IN ('access', 'refresh')),
      expires_at TIMESTAMPTZ NOT NULL,
      used       BOOLEAN NOT NULL DEFAULT false
    );
    CREATE INDEX oauth_token_grant ON oauth_token (grant_id);
    CREATE INDEX oauth_token_expires ON oauth_token (expires_at);`,
  `CREATE TABLE oauth_client (
      id            TEXT COLLATE "C" PRIMARY KEY,
      name          TEXT NOT NULL,
      redirect_uris JSONB NOT NULL,
      created_at    TIMESTAMPTZ NOT NULL
    );`,
  `ALTER TABLE auth_session ADD COLUMN authenticated_at TIMESTAMPTZ;
    CREATE TABLE oauth_request (
      id             TEXT COLLATE "C" PRIMARY KEY,
      user_id        TEXT COLLATE "C" NOT NULL REFERENCES account (id) ON DELETE CASCADE,
      session_hash   TEXT COLLATE "C" NOT NULL,
      client_id      TEXT NOT NULL,
      client_name    TEXT NOT NULL,
      redirect_uri   TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      resource       TEXT NOT NULL,
      state          TEXT,
      created_at     TIMESTAMPTZ NOT NULL,
      expires_at     TIMESTAMPTZ NOT NULL
    );
    CREATE INDEX oauth_request_user ON oauth_request (user_id);
    CREATE INDEX oauth_request_expires ON oauth_request (expires_at);`,
  `ALTER TABLE account ADD COLUMN approver BOOLEAN NOT NULL DEFAULT false;
    UPDATE account SET approver = true WHERE role = 'admin';`,
  // Null means never given or taken, as the memory adapter leaves it. Readers then decide from the role.
  `ALTER TABLE account ALTER COLUMN approver DROP NOT NULL;
    ALTER TABLE account ALTER COLUMN approver DROP DEFAULT;`,
]

export const migration: Migrations.Plan = { scope: "identity", steps: STEPS }

export async function open(url: string): Promise<Store> {
  const sql = Database.open(url)
  await Migrations.applyAll(sql, [migration]).catch(async (cause: unknown) => {
    await sql.close()
    throw cause
  })
  return { ...connect(sql), close: () => sql.close() }
}

interface AccountRow {
  id: string
  email: string
  name: string
  role: string
  password_hash: string | null
  disabled: boolean
  created_at: Date | string
  updated_at: Date | string
  mfa_secret: string | null
  mfa_pending_secret: string | null
  mfa_recovery_codes: unknown
  mfa_last_used_step: number | null
  passkeys: unknown
  service: boolean
  region: string | null
  agent_id: string | null
  approver: boolean | null
}

interface RunAsGrantRow {
  user_id: string
  grantee_id: string
  created_at: Date | string
}

interface EventRow {
  id: number | string | bigint
  user_id: string | null
  type: string
  detail: string | null
  created_at: Date | string
}

interface SessionRow {
  token_hash: string
  user_id: string
  expires_at: Date | string
  created_at: Date | string
  last_seen_at: Date | string
  idle_expires_at: Date | string
  ip: string | null
  user_agent: string | null
  authenticated_at: Date | string | null
}

interface AuthTokenRow {
  id: string
  user_id: string
  kind: string
  token_hash: string
  expires_at: Date | string
  created_at: Date | string
}

interface PersonalAccessTokenRow {
  id: string
  user_id: string
  name: string
  token_hash: string
  scopes: string
  expires_at: Date | string
  created_at: Date | string
  last_used_at: Date | string | null
}

interface OAuthGrantRow {
  id: string
  user_id: string
  client_id: string
  client_name: string
  redirect_host: string
  resource: string
  scopes: unknown
  approvals: boolean
  created_at: Date | string
  expires_at: Date | string
  last_used_at: Date | string | null
  revoked_at: Date | string | null
}

interface OAuthClientRow {
  id: string
  name: string
  redirect_uris: unknown
  created_at: Date | string
}

interface OAuthRequestRow {
  id: string
  user_id: string
  session_hash: string
  client_id: string
  client_name: string
  redirect_uri: string
  code_challenge: string
  resource: string
  state: string | null
  created_at: Date | string
  expires_at: Date | string
}

interface OAuthCodeRow {
  code_hash: string
  user_id: string
  client_id: string
  client_name: string
  redirect_uri: string
  code_challenge: string
  resource: string
  scopes: unknown
  approvals: boolean
  created_at: Date | string
  expires_at: Date | string
  used: boolean
  grant_id: string | null
}

interface IdentityRow {
  provider: string
  subject: string
  user_id: string
}

function iso(value: Date | string) {
  return new Date(value).toISOString()
}

function readPasskeys(raw: unknown): Passkey[] | undefined {
  const parsed =
    typeof raw === "string"
      ? (() => {
          try {
            return JSON.parse(raw)
          } catch {
            return undefined
          }
        })()
      : raw
  if (!Array.isArray(parsed)) return undefined
  const passkeys = parsed.flatMap((item): Passkey[] => {
    if (!item || typeof item !== "object") return []
    const record = item as Record<string, unknown>
    const transports = Array.isArray(record.transports)
      ? record.transports.filter((transport): transport is string => typeof transport === "string")
      : undefined
    if (
      typeof record.credentialID !== "string" ||
      typeof record.name !== "string" ||
      typeof record.publicKey !== "string" ||
      typeof record.counter !== "number" ||
      typeof record.createdAt !== "string"
    )
      return []
    return [
      {
        name: record.name,
        credentialID: record.credentialID,
        publicKey: record.publicKey,
        counter: record.counter,
        ...(transports && transports.length > 0 ? { transports } : {}),
        createdAt: record.createdAt,
        ...(typeof record.lastUsedAt === "string" ? { lastUsedAt: record.lastUsedAt } : {}),
      },
    ]
  })
  return passkeys.length > 0 ? passkeys : undefined
}

function readAccount(row: AccountRow): Account {
  const passkeys = readPasskeys(row.passkeys)
  const rawRecovery =
    typeof row.mfa_recovery_codes === "string"
      ? (() => {
          try {
            return JSON.parse(row.mfa_recovery_codes)
          } catch {
            return undefined
          }
        })()
      : row.mfa_recovery_codes
  const recoveryCodes = Array.isArray(rawRecovery)
    ? rawRecovery.filter((value): value is string => typeof value === "string")
    : []
  const lastUsedStep = row.mfa_last_used_step === null ? undefined : Number(row.mfa_last_used_step)
  const hasMfa =
    row.mfa_secret !== null || row.mfa_pending_secret !== null || recoveryCodes.length > 0 || lastUsedStep !== undefined
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: Auth.Role.parse(row.role),
    ...(row.approver === null ? {} : { approver: row.approver }),
    passwordHash: row.password_hash,
    disabled: row.disabled,
    ...(row.service ? { service: true } : {}),
    ...(row.agent_id ? { agentID: row.agent_id } : {}),
    ...(row.region === null ? {} : { region: row.region }),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    ...(hasMfa
      ? {
          mfa: {
            ...(row.mfa_secret === null ? {} : { secret: row.mfa_secret }),
            ...(row.mfa_pending_secret === null ? {} : { pendingSecret: row.mfa_pending_secret }),
            ...(recoveryCodes.length === 0 ? {} : { recoveryCodes }),
            ...(lastUsedStep === undefined ? {} : { lastUsedStep }),
          },
        }
      : {}),
    ...(passkeys ? { passkeys } : {}),
  }
}

function readEvent(row: EventRow): StoredAuthEvent {
  return {
    seq: Number(row.id),
    userID: row.user_id,
    type: row.type as AuthEvent["type"],
    time: iso(row.created_at),
    ...(row.detail === null ? {} : { detail: row.detail }),
  }
}

function mfaValues(account: Account) {
  const mfa = account.mfa
  return {
    secret: mfa?.secret ?? null,
    pending: mfa?.pendingSecret ?? null,
    recovery: mfa?.recoveryCodes && mfa.recoveryCodes.length > 0 ? JSON.stringify(mfa.recoveryCodes) : null,
    lastStep: mfa?.lastUsedStep ?? null,
  }
}

function passkeyValues(account: Account) {
  return account.passkeys && account.passkeys.length > 0 ? JSON.stringify(account.passkeys) : null
}

function readSession(row: SessionRow): Session {
  const session = normalizeSession({
    tokenHash: row.token_hash,
    userID: row.user_id,
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    lastSeenAt: iso(row.last_seen_at),
    idleExpiresAt: iso(row.idle_expires_at),
    ip: row.ip,
    userAgent: row.user_agent,
  })
  return row.authenticated_at === null ? session : { ...session, authenticatedAt: iso(row.authenticated_at) }
}

function readAuthToken(row: AuthTokenRow): AuthToken {
  return {
    id: row.id,
    userID: row.user_id,
    kind: row.kind as TokenKind,
    tokenHash: row.token_hash,
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
  }
}

function readPersonalAccessToken(row: PersonalAccessTokenRow): PersonalAccessToken {
  return {
    id: row.id,
    userID: row.user_id,
    name: row.name,
    tokenHash: row.token_hash,
    scopes: Auth.Scope.array().parse(JSON.parse(row.scopes)),
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    lastUsedAt: row.last_used_at === null ? null : iso(row.last_used_at),
  }
}

function readStrings(raw: unknown): string[] {
  return z.array(z.string()).parse(typeof raw === "string" ? JSON.parse(raw) : raw)
}

function readOAuthGrant(row: OAuthGrantRow): OAuthGrant {
  return {
    id: row.id,
    userID: row.user_id,
    clientID: row.client_id,
    clientName: row.client_name,
    redirectHost: row.redirect_host,
    resource: row.resource,
    scopes: readStrings(row.scopes),
    approvals: row.approvals,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    lastUsedAt: row.last_used_at === null ? null : iso(row.last_used_at),
    revokedAt: row.revoked_at === null ? null : iso(row.revoked_at),
  }
}

function readOAuthClient(row: OAuthClientRow): OAuthClient.Info {
  return {
    id: row.id,
    name: row.name,
    redirectURIs: readStrings(row.redirect_uris),
    createdAt: iso(row.created_at),
  }
}

function readOAuthRequest(row: OAuthRequestRow): OAuthRequest {
  return {
    id: row.id,
    userID: row.user_id,
    sessionHash: row.session_hash,
    clientID: row.client_id,
    clientName: row.client_name,
    redirectURI: row.redirect_uri,
    codeChallenge: row.code_challenge,
    resource: row.resource,
    state: row.state,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
  }
}

function readOAuthCode(row: OAuthCodeRow): OAuthCode {
  return {
    codeHash: row.code_hash,
    userID: row.user_id,
    clientID: row.client_id,
    clientName: row.client_name,
    redirectURI: row.redirect_uri,
    codeChallenge: row.code_challenge,
    resource: row.resource,
    scopes: readStrings(row.scopes),
    approvals: row.approvals,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
  }
}

/** True when the time is not after `now`. */
function past(time: Date | string, now: string) {
  return new Date(time).getTime() <= Date.parse(now)
}

async function addOAuthTokens(tx: SQL, grantID: string, tokens: OAuthTokens) {
  await tx`INSERT INTO oauth_token (token_hash, grant_id, kind, expires_at) VALUES
    (${tokens.accessHash}, ${grantID}, 'access', ${tokens.accessExpiresAt}::timestamptz),
    (${tokens.refreshHash}, ${grantID}, 'refresh', ${tokens.refreshExpiresAt}::timestamptz)`
}

/**
 * Codes go first: an exchange in progress holds its code's row, so its new grant is committed, and seen, before the
 * grants are revoked.
 */
async function revokeOAuthForUser(tx: SQL, userID: string, now: string) {
  await tx`DELETE FROM oauth_code WHERE user_id = ${userID}`
  await tx`DELETE FROM oauth_request WHERE user_id = ${userID}`
  const rows = await tx<OAuthGrantRow[]>`UPDATE oauth_grant SET revoked_at = ${now}::timestamptz
    WHERE user_id = ${userID} AND revoked_at IS NULL RETURNING *`
  for (const row of rows) await addEvent(tx, oauthEvent("oauth.revoked", readOAuthGrant(row), now, "account_changed"))
}

async function addEvent(sql: SQL, event: AuthEvent) {
  await sql`INSERT INTO auth_event (user_id, type, detail, created_at)
    VALUES (${event.userID}, ${event.type}, ${event.detail ?? null}, ${event.time}::timestamptz)`
}

function readIdentity(row: IdentityRow): Identity {
  return { provider: row.provider, subject: row.subject, userID: row.user_id }
}

export function connect(sql: SQL): Store {
  return {
    async listUsers() {
      const rows = await sql<AccountRow[]>`SELECT * FROM account ORDER BY created_at, id`
      return rows.map(readAccount)
    },
    async user(id) {
      const rows = await sql<AccountRow[]>`SELECT * FROM account WHERE id = ${id}`
      return rows[0] ? readAccount(rows[0]) : undefined
    },
    async userByEmail(email) {
      const rows = await sql<AccountRow[]>`SELECT * FROM account WHERE lower(email) = lower(${email})`
      return rows[0] ? readAccount(rows[0]) : undefined
    },
    async createUser(account) {
      const mfa = mfaValues(account)
      const passkeys = passkeyValues(account)
      await sql`INSERT INTO account
        (id, email, name, role, approver, password_hash, disabled, service, created_at, updated_at,
          mfa_secret, mfa_pending_secret, mfa_recovery_codes, mfa_last_used_step, passkeys, region, agent_id)
        VALUES (${account.id}, ${account.email}, ${account.name}, ${account.role},
          ${account.approver ?? null}, ${account.passwordHash},
          ${account.disabled}, ${account.service === true}, ${account.createdAt}::timestamptz,
          ${account.updatedAt}::timestamptz,
          ${mfa.secret}, ${mfa.pending}, ${mfa.recovery}::text::jsonb, ${mfa.lastStep},
          ${passkeys}::text::jsonb, ${account.region ?? null}, ${account.agentID ?? null})`
    },
    async updateUser(account) {
      const mfa = mfaValues(account)
      const passkeys = passkeyValues(account)
      await sql`UPDATE account SET
        email = ${account.email}, name = ${account.name}, role = ${account.role},
        approver = ${account.approver ?? null},
        password_hash = ${account.passwordHash}, disabled = ${account.disabled},
        service = ${account.service === true},
        mfa_secret = ${mfa.secret}, mfa_pending_secret = ${mfa.pending},
        mfa_recovery_codes = ${mfa.recovery}::text::jsonb, mfa_last_used_step = ${mfa.lastStep},
        passkeys = ${passkeys}::text::jsonb, region = ${account.region ?? null},
        agent_id = ${account.agentID ?? null},
        updated_at = ${account.updatedAt}::timestamptz
        WHERE id = ${account.id}`
    },
    async replaceMfaSecret(userID, field, expected, next) {
      const rows: { id: string }[] =
        field === "secret"
          ? await sql`UPDATE account SET mfa_secret = ${next}
              WHERE id = ${userID} AND mfa_secret = ${expected} RETURNING id`
          : await sql`UPDATE account SET mfa_pending_secret = ${next}
              WHERE id = ${userID} AND mfa_pending_secret = ${expected} RETURNING id`
      return rows.length > 0
    },
    async updateUserAndRevokeSessions(account) {
      const mfa = mfaValues(account)
      const passkeys = passkeyValues(account)
      await Database.transaction(sql, async (tx) => {
        await tx`UPDATE account SET
          email = ${account.email}, name = ${account.name}, role = ${account.role},
          approver = ${account.approver ?? null},
          password_hash = ${account.passwordHash}, disabled = ${account.disabled},
          service = ${account.service === true},
          mfa_secret = ${mfa.secret}, mfa_pending_secret = ${mfa.pending},
          mfa_recovery_codes = ${mfa.recovery}::text::jsonb, mfa_last_used_step = ${mfa.lastStep},
          passkeys = ${passkeys}::text::jsonb, region = ${account.region ?? null},
          agent_id = ${account.agentID ?? null},
          updated_at = ${account.updatedAt}::timestamptz
          WHERE id = ${account.id}`
        await tx`DELETE FROM auth_session WHERE user_id = ${account.id}`
        await tx`DELETE FROM personal_access_token WHERE user_id = ${account.id}`
        await tx`DELETE FROM auth_token WHERE user_id = ${account.id}`
        await revokeOAuthForUser(tx, account.id, account.updatedAt)
      })
    },
    async deleteUser(userID) {
      const rows: unknown[] = await sql`DELETE FROM account WHERE id = ${userID} RETURNING id`
      return rows.length > 0
    },
    async deleteSessionsForUser(userID) {
      await sql`DELETE FROM auth_session WHERE user_id = ${userID}`
    },
    async createAuthToken(token) {
      await sql`INSERT INTO auth_token (id, user_id, kind, token_hash, expires_at, created_at)
        VALUES (${token.id}, ${token.userID}, ${token.kind}, ${token.tokenHash},
          ${token.expiresAt}::timestamptz, ${token.createdAt}::timestamptz)`
    },
    async authToken(tokenHash) {
      const rows = await sql<AuthTokenRow[]>`SELECT * FROM auth_token WHERE token_hash = ${tokenHash}`
      return rows[0] ? readAuthToken(rows[0]) : undefined
    },
    async deleteAuthToken(tokenHash) {
      const rows: unknown[] = await sql`DELETE FROM auth_token WHERE token_hash = ${tokenHash} RETURNING id`
      return rows.length > 0
    },
    async deleteAuthTokensForUser(userID, kind) {
      if (kind === undefined) await sql`DELETE FROM auth_token WHERE user_id = ${userID}`
      else await sql`DELETE FROM auth_token WHERE user_id = ${userID} AND kind = ${kind}`
    },
    async consumeAuthToken({ tokenHash, kind, account, now }) {
      return Database.transaction(sql, async (tx) => {
        const rows: { id: string }[] = await tx`DELETE FROM auth_token
          WHERE token_hash = ${tokenHash} AND kind = ${kind} AND expires_at > ${now}::timestamptz RETURNING id`
        if (rows.length === 0) return false
        await tx`UPDATE account SET
          email = ${account.email}, name = ${account.name}, role = ${account.role},
          approver = ${account.approver ?? null},
          password_hash = ${account.passwordHash}, disabled = ${account.disabled},
          service = ${account.service === true},
          updated_at = ${account.updatedAt}::timestamptz
          WHERE id = ${account.id}`
        await tx`DELETE FROM auth_session WHERE user_id = ${account.id}`
        await tx`DELETE FROM personal_access_token WHERE user_id = ${account.id}`
        await tx`DELETE FROM auth_token WHERE user_id = ${account.id}`
        await revokeOAuthForUser(tx, account.id, now)
        return true
      })
    },
    async createSession(input) {
      const session = normalizeSession(input)
      await sql`INSERT INTO auth_session
        (token_hash, user_id, expires_at, created_at, last_seen_at, idle_expires_at, ip, user_agent)
        VALUES (${session.tokenHash}, ${session.userID}, ${session.expiresAt}::timestamptz,
          ${session.createdAt}::timestamptz, ${session.lastSeenAt}::timestamptz,
          ${session.idleExpiresAt}::timestamptz, ${session.ip}, ${session.userAgent})`
    },
    async session(tokenHash) {
      const rows = await sql<SessionRow[]>`SELECT * FROM auth_session WHERE token_hash = ${tokenHash}`
      return rows[0] ? readSession(rows[0]) : undefined
    },
    async listSessionsForUser(userID) {
      const rows = await sql<SessionRow[]>`SELECT * FROM auth_session
        WHERE user_id = ${userID} ORDER BY created_at, token_hash`
      return rows.map(readSession)
    },
    async touchSession(tokenHash, now, idleExpiresAt) {
      const rows: unknown[] = await sql`UPDATE auth_session SET
        last_seen_at = ${now}::timestamptz, idle_expires_at = ${idleExpiresAt}::timestamptz
        WHERE token_hash = ${tokenHash} RETURNING token_hash`
      return rows.length > 0
    },
    async confirmSession(tokenHash, at) {
      const rows: unknown[] = await sql`UPDATE auth_session SET authenticated_at = ${at}::timestamptz
        WHERE token_hash = ${tokenHash} RETURNING token_hash`
      return rows.length > 0
    },
    async deleteSession(tokenHash) {
      const rows: unknown[] = await sql`DELETE FROM auth_session WHERE token_hash = ${tokenHash} RETURNING token_hash`
      return rows.length > 0
    },
    async deleteSessionForUser(userID, tokenHash) {
      const rows: unknown[] = await sql`DELETE FROM auth_session
        WHERE user_id = ${userID} AND token_hash = ${tokenHash} RETURNING token_hash`
      return rows.length > 0
    },
    async deleteExpiredSessions(now = new Date().toISOString()) {
      await sql`DELETE FROM auth_session
        WHERE expires_at <= ${now}::timestamptz OR idle_expires_at <= ${now}::timestamptz`
    },
    async createPersonalAccessToken(token) {
      await sql`INSERT INTO personal_access_token
        (id, user_id, name, token_hash, scopes, expires_at, created_at, last_used_at)
        VALUES (${token.id}, ${token.userID}, ${token.name}, ${token.tokenHash},
          ${JSON.stringify(token.scopes)}::text::jsonb, ${token.expiresAt}::timestamptz,
          ${token.createdAt}::timestamptz, ${token.lastUsedAt ?? null}::timestamptz)`
    },
    async personalAccessToken(tokenHash) {
      const rows = await sql<PersonalAccessTokenRow[]>`SELECT id, user_id, name, token_hash, scopes::text AS scopes,
        expires_at, created_at, last_used_at
        FROM personal_access_token WHERE token_hash = ${tokenHash}`
      return rows[0] ? readPersonalAccessToken(rows[0]) : undefined
    },
    async listPersonalAccessTokensForUser(userID) {
      const rows = await sql<PersonalAccessTokenRow[]>`SELECT id, user_id, name, token_hash, scopes::text AS scopes,
        expires_at, created_at, last_used_at
        FROM personal_access_token WHERE user_id = ${userID} ORDER BY created_at, id`
      return rows.map(readPersonalAccessToken)
    },
    async touchPersonalAccessToken(tokenHash, now) {
      const rows: unknown[] = await sql`UPDATE personal_access_token SET last_used_at = ${now}::timestamptz
        WHERE token_hash = ${tokenHash} RETURNING id`
      return rows.length > 0
    },
    async deletePersonalAccessTokenForUser(userID, id) {
      const rows: unknown[] = await sql`DELETE FROM personal_access_token
        WHERE user_id = ${userID} AND id = ${id} RETURNING id`
      return rows.length > 0
    },
    async createOAuthClient(client) {
      await sql`INSERT INTO oauth_client (id, name, redirect_uris, created_at)
        VALUES (${client.id}, ${client.name}, ${JSON.stringify(client.redirectURIs)}::text::jsonb,
          ${client.createdAt}::timestamptz)`
    },
    async oauthClient(id) {
      const rows = await sql<OAuthClientRow[]>`SELECT * FROM oauth_client WHERE id = ${id}`
      return rows[0] ? readOAuthClient(rows[0]) : undefined
    },
    async listOAuthClients() {
      const rows = await sql<OAuthClientRow[]>`SELECT * FROM oauth_client ORDER BY id`
      return rows.map(readOAuthClient)
    },
    async deleteOAuthClient(id) {
      const rows: unknown[] = await sql`DELETE FROM oauth_client WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    async createOAuthRequest(request) {
      await sql`INSERT INTO oauth_request (id, user_id, session_hash, client_id, client_name, redirect_uri,
          code_challenge, resource, state, created_at, expires_at)
        VALUES (${request.id}, ${request.userID}, ${request.sessionHash}, ${request.clientID}, ${request.clientName},
          ${request.redirectURI}, ${request.codeChallenge}, ${request.resource}, ${request.state},
          ${request.createdAt}::timestamptz, ${request.expiresAt}::timestamptz)`
    },
    async takeOAuthRequest({ id, userID, sessionHash, now }) {
      const rows = await sql<OAuthRequestRow[]>`DELETE FROM oauth_request
        WHERE id = ${id} AND user_id = ${userID} AND session_hash = ${sessionHash}
          AND expires_at > ${now}::timestamptz RETURNING *`
      return rows[0] ? readOAuthRequest(rows[0]) : undefined
    },
    async createOAuthCode(code) {
      await sql`INSERT INTO oauth_code
        (code_hash, user_id, client_id, client_name, redirect_uri, code_challenge, resource, scopes, approvals,
          created_at, expires_at)
        VALUES (${code.codeHash}, ${code.userID}, ${code.clientID}, ${code.clientName}, ${code.redirectURI},
          ${code.codeChallenge}, ${code.resource}, ${JSON.stringify(code.scopes)}::text::jsonb, ${code.approvals},
          ${code.createdAt}::timestamptz, ${code.expiresAt}::timestamptz)`
    },
    async exchangeOAuthCode({ codeHash, now, accept }) {
      return Database.transaction(sql, async (tx) => {
        // The row lock makes a second exchange wait, and then see the code as used.
        const rows = await tx<OAuthCodeRow[]>`SELECT * FROM oauth_code WHERE code_hash = ${codeHash} FOR UPDATE`
        const row = rows[0]
        if (!row) return { result: "unknown" }
        if (row.used) {
          const ended = await tx<OAuthGrantRow[]>`UPDATE oauth_grant SET revoked_at = ${now}::timestamptz
            WHERE id = ${row.grant_id} AND revoked_at IS NULL RETURNING *`
          if (ended[0]) await addEvent(tx, oauthEvent("oauth.code_reused", readOAuthGrant(ended[0]), now))
          return { result: "reused" }
        }
        if (past(row.expires_at, now)) return { result: "unknown" }
        const accepted = accept(readOAuthCode(row))
        await tx`UPDATE oauth_code SET used = true, grant_id = ${accepted?.grant.id ?? null}
          WHERE code_hash = ${codeHash}`
        if (!accepted) return { result: "refused" }
        const grant = accepted.grant
        await tx`INSERT INTO oauth_grant
          (id, user_id, client_id, client_name, redirect_host, resource, scopes, approvals, created_at, expires_at)
          VALUES (${grant.id}, ${grant.userID}, ${grant.clientID}, ${grant.clientName}, ${grant.redirectHost},
            ${grant.resource}, ${JSON.stringify(grant.scopes)}::text::jsonb, ${grant.approvals},
            ${grant.createdAt}::timestamptz, ${grant.expiresAt}::timestamptz)`
        await addOAuthTokens(tx, grant.id, accepted.tokens)
        await addEvent(tx, oauthEvent("oauth.granted", grant, now))
        return { result: "issued", grant }
      })
    },
    async rotateOAuthToken({ refreshHash, now, accept }) {
      return Database.transaction(sql, async (tx) => {
        // The grant is locked, not the token, so it cannot be revoked while new tokens are being added to it.
        const grants = await tx<OAuthGrantRow[]>`SELECT * FROM oauth_grant
          WHERE id = (SELECT grant_id FROM oauth_token WHERE token_hash = ${refreshHash} AND kind = 'refresh')
          FOR UPDATE`
        const row = grants[0]
        if (!row || row.revoked_at !== null || past(row.expires_at, now)) return { result: "unknown" }
        // Read after the lock, so a rotation that just finished is seen.
        const tokens = await tx<{ used: boolean; expires_at: Date | string }[]>`SELECT used, expires_at
          FROM oauth_token WHERE token_hash = ${refreshHash}`
        const token = tokens[0]
        if (!token) return { result: "unknown" }
        if (token.used) {
          await tx`UPDATE oauth_grant SET revoked_at = ${now}::timestamptz WHERE id = ${row.id}`
          await addEvent(tx, oauthEvent("oauth.refresh_reused", readOAuthGrant(row), now))
          return { result: "reused" }
        }
        if (past(token.expires_at, now)) return { result: "unknown" }
        const grant = readOAuthGrant(row)
        const next = accept(grant)
        if (!next) return { result: "refused" }
        await tx`UPDATE oauth_token SET used = true WHERE token_hash = ${refreshHash}`
        await addOAuthTokens(tx, grant.id, next)
        return { result: "issued", grant }
      })
    },
    async oauthAccess(accessHash, now) {
      const rows = await sql<OAuthGrantRow[]>`SELECT oauth_grant.* FROM oauth_token
        JOIN oauth_grant ON oauth_grant.id = oauth_token.grant_id
        WHERE oauth_token.token_hash = ${accessHash} AND oauth_token.kind = 'access'
          AND oauth_token.expires_at > ${now}::timestamptz
          AND oauth_grant.expires_at > ${now}::timestamptz AND oauth_grant.revoked_at IS NULL`
      return rows[0] ? readOAuthGrant(rows[0]) : undefined
    },
    async oauthGrant(id) {
      const rows = await sql<OAuthGrantRow[]>`SELECT * FROM oauth_grant WHERE id = ${id}`
      return rows[0] ? readOAuthGrant(rows[0]) : undefined
    },
    async oauthTokenGrant(tokenHash) {
      const rows = await sql<OAuthGrantRow[]>`SELECT oauth_grant.* FROM oauth_token
        JOIN oauth_grant ON oauth_grant.id = oauth_token.grant_id WHERE oauth_token.token_hash = ${tokenHash}`
      return rows[0] ? readOAuthGrant(rows[0]) : undefined
    },
    async listOAuthGrantsForUser(userID) {
      const rows = await sql<OAuthGrantRow[]>`SELECT * FROM oauth_grant
        WHERE user_id = ${userID} ORDER BY created_at, id`
      return rows.map(readOAuthGrant)
    },
    async touchOAuthGrant(id, now) {
      const rows: unknown[] = await sql`UPDATE oauth_grant SET last_used_at = ${now}::timestamptz
        WHERE id = ${id} RETURNING id`
      return rows.length > 0
    },
    async revokeOAuthGrant(id, now, reason, actorID) {
      return Database.transaction(sql, async (tx) => {
        const rows = await tx<OAuthGrantRow[]>`UPDATE oauth_grant SET revoked_at = ${now}::timestamptz
          WHERE id = ${id} AND revoked_at IS NULL RETURNING *`
        if (!rows[0]) return false
        await addEvent(tx, oauthEvent("oauth.revoked", readOAuthGrant(rows[0]), now, reason, actorID))
        return true
      })
    },
    async deleteExpiredOAuth(now = new Date().toISOString()) {
      await sql`DELETE FROM oauth_code WHERE expires_at <= ${now}::timestamptz`
      await sql`DELETE FROM oauth_request WHERE expires_at <= ${now}::timestamptz`
      await sql`DELETE FROM oauth_token WHERE expires_at <= ${now}::timestamptz`
      await sql`DELETE FROM oauth_grant WHERE expires_at <= ${now}::timestamptz`
    },
    async identity(provider, subject) {
      const rows = await sql<IdentityRow[]>`SELECT provider, subject, user_id FROM auth_identity
        WHERE provider = ${provider} AND subject = ${subject}`
      return rows[0] ? readIdentity(rows[0]) : undefined
    },
    async identitiesForUser(userID) {
      const rows = await sql<IdentityRow[]>`SELECT provider, subject, user_id FROM auth_identity
        WHERE user_id = ${userID} ORDER BY provider COLLATE "C", subject COLLATE "C"`
      return rows.map(readIdentity)
    },
    async createIdentity(identity) {
      await sql`INSERT INTO auth_identity (provider, subject, user_id)
        VALUES (${identity.provider}, ${identity.subject}, ${identity.userID})`
    },
    async deleteIdentity(provider, subject, userID) {
      const rows: unknown[] = await sql`DELETE FROM auth_identity
        WHERE provider = ${provider} AND subject = ${subject} AND user_id = ${userID} RETURNING provider`
      return rows.length > 0
    },
    async listRunAsGrants(userID) {
      const rows =
        userID === undefined
          ? await sql<RunAsGrantRow[]>`SELECT user_id, grantee_id, created_at FROM run_as_grant
            ORDER BY created_at, user_id COLLATE "C", grantee_id COLLATE "C"`
          : await sql<RunAsGrantRow[]>`SELECT user_id, grantee_id, created_at FROM run_as_grant
            WHERE user_id = ${userID} OR grantee_id = ${userID}
            ORDER BY created_at, user_id COLLATE "C", grantee_id COLLATE "C"`
      return rows.map((row) => ({
        userID: row.user_id,
        granteeID: row.grantee_id,
        createdAt: iso(row.created_at),
      }))
    },
    async hasRunAsGrant(userID, granteeID) {
      const rows = await sql<{ exists: boolean }[]>`SELECT EXISTS (
        SELECT 1 FROM run_as_grant WHERE user_id = ${userID} AND grantee_id = ${granteeID}
      ) AS exists`
      return rows[0]?.exists === true
    },
    async createRunAsGrant(grant) {
      await sql`INSERT INTO run_as_grant (user_id, grantee_id, created_at)
        VALUES (${grant.userID}, ${grant.granteeID}, ${grant.createdAt}::timestamptz)
        ON CONFLICT (user_id, grantee_id) DO NOTHING`
    },
    async deleteRunAsGrant(userID, granteeID) {
      const rows: unknown[] = await sql`DELETE FROM run_as_grant
        WHERE user_id = ${userID} AND grantee_id = ${granteeID} RETURNING user_id`
      return rows.length > 0
    },
    async recordAuthEvent(event) {
      await addEvent(sql, event)
    },
    async authEvents(after = 0) {
      const rows = await sql<EventRow[]>`SELECT id, user_id, type, detail, created_at FROM auth_event
        WHERE id > ${after} ORDER BY id`
      return rows.map(readEvent)
    },
    close: async () => {},
  }
}
