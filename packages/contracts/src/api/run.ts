export * as RunRoutes from "./run"

import { z } from "zod"

import { AgUi } from "../ag-ui"
import { Artifact } from "../artifact"
import { Event } from "../event"
import { Evaluation } from "../evaluation"
import { Permission } from "../permission"
import { Run } from "../run"
import { RunAudit } from "../run-audit"
import { Score } from "../score"
import { Session } from "../session"
import { Wait } from "../wait"

export const artifact = {
  list: {
    method: "GET",
    path: "/api/artifacts",
    query: Artifact.ListQuery,
    response: Artifact.Page,
  },
  /** Creates a signed, expiring download link for one artifact the caller may see. */
  link: {
    method: "POST",
    path: "/api/artifacts/:artifactID/links",
    body: Artifact.LinkInput,
    response: Artifact.Link,
  },
  /** Public: redeems a signed link token; no session or Origin is required. */
  download: {
    method: "GET",
    path: "/api/artifacts/:artifactID/download",
    query: Artifact.DownloadQuery,
  },
} as const

export const run = {
  list: { method: "GET", path: "/api/runs", query: Run.ListQuery, response: Run.Page },
  create: { method: "POST", path: "/api/runs", body: Run.CreateInput, response: Run.Info },
  get: { method: "GET", path: "/api/runs/:runID", response: Run.Info },
  artifacts: { method: "GET", path: "/api/runs/:runID/artifacts", response: z.array(Artifact.Info) },
  download: {
    method: "GET",
    path: "/api/runs/:runID/artifacts/:artifactID/download",
    query: Artifact.VersionQuery,
  },
  /**
   * Replays stored events after `?after=<seq>` (or Last-Event-ID), then follows live ones until the run finishes.
   * A missing cursor starts at 0; an invalid one answers `400 bad_request`.
   */
  events: { method: "GET", path: "/api/runs/:runID/events", stream: Event.Streamed },
  /**
   * AG-UI 1.0 event stream for the same run. SSE `data` is one AG-UI event. First-party Chat and Studio reconnect
   * with `?after=<seq>` or `Last-Event-ID`; the expansion `seq` is the SSE `id`. A stock AG-UI client cannot resume.
   * The stream ends at a terminal run or at an interrupt while the Yellow Duck run stays waiting.
   */
  agUi: { method: "GET", path: "/api/runs/:runID/ag-ui", stream: AgUi.Info },
  cancel: { method: "POST", path: "/api/runs/:runID/cancel" },
  /**
   * The run and what it delegated, explained without inputs or payloads. Only the run's user or an admin; anyone else
   * gets `404`.
   */
  audit: { method: "GET", path: "/api/runs/:runID/audit", response: RunAudit.Info },
  /** The same as a JSON attachment. Access is decided again here, whatever was read before. */
  auditExport: { method: "GET", path: "/api/runs/:runID/audit/export", response: RunAudit.Info },
  /** The records of the run's writes, oldest first. */
  writes: { method: "GET", path: "/api/runs/:runID/writes", response: z.array(Run.Write) },
  /**
   * A person's finding about a write whose outcome is unknown, recorded once beside the original outcome. Answers
   * `409 conflict` when that write is not waiting for one.
   */
  review: {
    method: "POST",
    path: "/api/runs/:runID/writes/:writeID/review",
    body: Run.ReviewInput,
    response: Run.Write,
  },
  /** Answers a pending `ask_user` question, or queues a message for the next step of a running run. */
  input: { method: "POST", path: "/api/runs/:runID/input", body: Permission.Input },
  /** Scores recorded for this run, oldest first. */
  scores: { method: "GET", path: "/api/runs/:runID/scores", response: z.array(Score.Info) },
  /** The caller labels a scorer's score of this run. Feedback scores are already a person's judgment. */
  labelScore: {
    method: "PUT",
    path: "/api/runs/:runID/scores/:scoreID/label",
    body: Score.LabelInput,
    response: Score.Label,
  },
  evaluations: { method: "GET", path: "/api/runs/:runID/evaluations", response: z.array(Evaluation.Info) },
  /** The run's owner records thumbs-up or thumbs-down feedback as a user score. */
  feedback: {
    method: "POST",
    path: "/api/runs/:runID/feedback",
    body: Score.FeedbackInput,
    response: Score.Info,
  },
} as const

export const session = {
  list: { method: "GET", path: "/api/sessions", query: Session.ListQuery, response: Session.Page },
  create: { method: "POST", path: "/api/sessions", body: Session.CreateInput, response: Session.Info },
  get: {
    method: "GET",
    path: "/api/sessions/:sessionID",
    response: z.object({ session: Session.Info, runs: z.array(Run.Info) }),
  },
  update: { method: "PATCH", path: "/api/sessions/:sessionID", body: Session.UpdateInput, response: Session.Info },
  remove: { method: "DELETE", path: "/api/sessions/:sessionID" },
  /**
   * Regenerates an answer or sends an edited message: a new session holding the turns before `runID` starts a run.
   * The source session is kept. Writes made by the replaced turns need approval before the branch repeats them.
   */
  branch: {
    method: "POST",
    path: "/api/sessions/:sessionID/branches",
    body: Session.BranchInput,
    response: z.object({ session: Session.Info, run: Run.Info }),
  },
  /**
   * Uploads a file into the session workspace (raw body, `X-File-Name` header, at most
   * `Artifact.MAX_UPLOAD_BYTES`). Run attachments refer to the returned artifact ID.
   */
  upload: { method: "POST", path: "/api/sessions/:sessionID/files", response: Artifact.Info },
} as const

export const wait = {
  /** Pending requests the caller may answer now. */
  list: { method: "GET", path: "/api/waits", query: Wait.Query, response: z.array(Wait.Info) },
  get: { method: "GET", path: "/api/waits/:waitID", response: Wait.Info },
  reply: { method: "POST", path: "/api/waits/:waitID/reply", body: Wait.Reply, response: Wait.Info },
} as const

export const permission = {
  list: { method: "GET", path: "/api/permissions", response: z.array(Permission.Request) },
  reply: { method: "POST", path: "/api/permissions/:requestID/reply", body: Permission.ReplyInput },
  rules: { method: "GET", path: "/api/permissions/rules", response: z.array(Permission.SavedRule) },
  forget: { method: "DELETE", path: "/api/permissions/rules/:ruleID" },
} as const
