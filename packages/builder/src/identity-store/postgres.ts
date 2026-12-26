export * as PostgresIdentityStore from "./postgres"

import { Database } from "@xone/agent/store/database"
import { Migrations } from "@xone/agent/store/migrations"
import { Auth } from "@xone/contracts/auth"
import { SQL } from "bun"

import type {
  Account,
  AuthEvent,
  AuthToken,
  Identity,
  Passkey,
  PersonalAccessToken,
  Session,
  TokenKind,
} from "../identity-store"
import type { Store } from "../identity-store"
import { normalizeSession } from "../identity-store"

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
}

interface RunAsGrantRow {
  user_id: string
  grantee_id: string
  created_at: Date | string
}

interface EventRow {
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
    passwordHash: row.password_hash,
    disabled: row.disabled,
    ...(row.service ? { service: true } : {}),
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

function readEvent(row: EventRow): AuthEvent {
  return {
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
  return normalizeSession({
    tokenHash: row.token_hash,
    userID: row.user_id,
    expiresAt: iso(row.expires_at),
    createdAt: iso(row.created_at),
    lastSeenAt: iso(row.last_seen_at),
    idleExpiresAt: iso(row.idle_expires_at),
    ip: row.ip,
    userAgent: row.user_agent,
  })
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
        (id, email, name, role, password_hash, disabled, service, created_at, updated_at,
          mfa_secret, mfa_pending_secret, mfa_recovery_codes, mfa_last_used_step, passkeys, region)
        VALUES (${account.id}, ${account.email}, ${account.name}, ${account.role}, ${account.passwordHash},
          ${account.disabled}, ${account.service === true}, ${account.createdAt}::timestamptz,
          ${account.updatedAt}::timestamptz,
          ${mfa.secret}, ${mfa.pending}, ${mfa.recovery}::text::jsonb, ${mfa.lastStep},
          ${passkeys}::text::jsonb, ${account.region ?? null})`
    },
    async updateUser(account) {
      const mfa = mfaValues(account)
      const passkeys = passkeyValues(account)
      await sql`UPDATE account SET
        email = ${account.email}, name = ${account.name}, role = ${account.role},
        password_hash = ${account.passwordHash}, disabled = ${account.disabled},
        service = ${account.service === true},
        mfa_secret = ${mfa.secret}, mfa_pending_secret = ${mfa.pending},
        mfa_recovery_codes = ${mfa.recovery}::text::jsonb, mfa_last_used_step = ${mfa.lastStep},
        passkeys = ${passkeys}::text::jsonb, region = ${account.region ?? null},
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
          password_hash = ${account.passwordHash}, disabled = ${account.disabled},
          service = ${account.service === true},
          mfa_secret = ${mfa.secret}, mfa_pending_secret = ${mfa.pending},
          mfa_recovery_codes = ${mfa.recovery}::text::jsonb, mfa_last_used_step = ${mfa.lastStep},
          passkeys = ${passkeys}::text::jsonb, region = ${account.region ?? null},
          updated_at = ${account.updatedAt}::timestamptz
          WHERE id = ${account.id}`
        await tx`DELETE FROM auth_session WHERE user_id = ${account.id}`
        await tx`DELETE FROM personal_access_token WHERE user_id = ${account.id}`
        await tx`DELETE FROM auth_token WHERE user_id = ${account.id}`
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
          password_hash = ${account.passwordHash}, disabled = ${account.disabled},
          service = ${account.service === true},
          updated_at = ${account.updatedAt}::timestamptz
          WHERE id = ${account.id}`
        await tx`DELETE FROM auth_session WHERE user_id = ${account.id}`
        await tx`DELETE FROM personal_access_token WHERE user_id = ${account.id}`
        await tx`DELETE FROM auth_token WHERE user_id = ${account.id}`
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
      await sql`INSERT INTO auth_event (user_id, type, detail, created_at)
        VALUES (${event.userID}, ${event.type}, ${event.detail ?? null}, ${event.time}::timestamptz)`
    },
    async authEvents() {
      const rows = await sql<EventRow[]>`SELECT user_id, type, detail, created_at FROM auth_event ORDER BY id`
      return rows.map(readEvent)
    },
    close: async () => {},
  }
}
