export * as RunRoutes from "./run"

import { z } from "zod"

import { AgUi } from "../ag-ui"
import { Artifact } from "../artifact"
import { Event } from "../event"
import { Evaluation } from "../evaluation"
import { McpApp } from "../mcp-app"
import { Permission } from "../permission"
import { Run } from "../run"
import { RunAudit } from "../run-audit"
import { Score } from "../score"
import { SharedExample } from "../shared-example"
import { Session } from "../session"
import { TaskList } from "../task-list"
import { Inbox } from "../inbox"
import { Wait } from "../wait"

export const artifact = {
  list: {
    method: "GET",
    path: "/api/artifacts",
    query: Artifact.ListQuery,
    response: Artifact.Page,
    public: true,
    tag: "Artifacts",
    summary: "List the files your runs produced",
  },
  /** Creates a signed, expiring download link for one artifact the caller may see. */
  link: {
    method: "POST",
    path: "/api/artifacts/:artifactID/links",
    body: Artifact.LinkInput,
    response: Artifact.Link,
    public: true,
    tag: "Artifacts",
    summary: "Create a signed, expiring download link",
  },
  /** Public: redeems a signed link token; no session or Origin is required. */
  download: {
    method: "GET",
    path: "/api/artifacts/:artifactID/download",
    query: Artifact.DownloadQuery,
    public: true,
    tag: "Artifacts",
    summary: "Download a file with a signed link",
    responseType: "application/octet-stream",
  },
} as const

export const run = {
  list: { method: "GET", path: "/api/runs", query: Run.ListQuery, response: Run.Page },
  create: {
    method: "POST",
    path: "/api/runs",
    body: Run.CreateInput,
    response: Run.Info,
    public: true,
    tag: "Runs",
    summary: "Start a run",
    description:
      "Give a `task` or the agent's declared `inputs`. A `label`, a `version` and `draft` exclude each other. A bound integration sends `Idempotency-Key`; repeating a request answers 200 with the first run.",
    status: [201, 200],
    headers: {
      "Idempotency-Key": { description: "The request identity of a bound integration." },
      traceparent: { description: "W3C trace context of the caller. The run's trace links to it." },
    },
  },
  get: {
    method: "GET",
    path: "/api/runs/:runID",
    response: Run.Info,
    public: true,
    tag: "Runs",
    summary: "Read a run",
  },
  /** What Chat needs to frame the MCP app of one finished call. `404` when it may not be shown now. */
  appView: {
    method: "GET",
    path: "/api/runs/:runID/calls/:callID/app",
    response: McpApp.View,
  },
  /** One tool call an app asks for, as a run of its own that never calls a model. */
  appCall: {
    method: "POST",
    path: "/api/runs/:runID/calls/:callID/app-calls",
    body: McpApp.CallInput,
    response: Run.Info,
    status: 201,
  },
  artifacts: {
    method: "GET",
    path: "/api/runs/:runID/artifacts",
    response: z.array(Artifact.Info),
    public: true,
    tag: "Artifacts",
    summary: "List the files of a run",
  },
  download: {
    method: "GET",
    path: "/api/runs/:runID/artifacts/:artifactID/download",
    query: Artifact.VersionQuery,
    public: true,
    tag: "Artifacts",
    summary: "Download a file of a run",
    responseType: "application/octet-stream",
  },
  /**
   * Replays stored events after `?after=<seq>` (or Last-Event-ID), then follows live ones until the run finishes.
   * A missing cursor starts at 0; an invalid one answers `400 bad_request`.
   */
  events: {
    method: "GET",
    path: "/api/runs/:runID/events",
    stream: Event.Streamed,
    public: true,
    tag: "Runs",
    summary: "Stream the events of a run",
    description:
      "Replays stored events after `after` (or `Last-Event-ID`), then follows live ones until the run finishes. A stored event's SSE `id` is its `seq`.",
    query: z.object({ after: z.coerce.number().int().min(0).optional() }),
    headers: { "Last-Event-ID": { description: "Resume after this event when `after` is not given." } },
  },
  /**
   * AG-UI 1.0 event stream for the same run. SSE `data` is one AG-UI event. First-party Chat and Studio reconnect
   * with `?after=<seq>` or `Last-Event-ID`; the expansion `seq` is the SSE `id`. A stock AG-UI client cannot resume.
   * The stream ends at a terminal run or at an interrupt while the Yellow Duck run stays waiting.
   */
  agUi: { method: "GET", path: "/api/runs/:runID/ag-ui", stream: AgUi.Info },
  /** Starts or resumes a run from an AG-UI `RunAgentInput` and streams that AG-UI run. */
  agUiRun: { method: "POST", path: "/api/agents/:agentID/ag-ui", body: AgUi.Input, stream: AgUi.Info },
  cancel: {
    method: "POST",
    path: "/api/runs/:runID/cancel",
    public: true,
    tag: "Runs",
    summary: "Cancel a running run",
  },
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
  /** What the run's owner could share with the agent's builder, cleaned. Stores nothing. */
  exampleDraft: { method: "GET", path: "/api/runs/:runID/example", response: SharedExample.Preview },
  /** The run's owner agrees to share the text they read and edited. */
  shareExample: {
    method: "POST",
    path: "/api/runs/:runID/example",
    body: SharedExample.ShareInput,
    response: SharedExample.Info,
  },
  /** The run's owner records thumbs-up or thumbs-down feedback as a user score. */
  feedback: {
    method: "POST",
    path: "/api/runs/:runID/feedback",
    body: Score.FeedbackInput,
    response: Score.Info,
  },
} as const

export const session = {
  list: {
    method: "GET",
    path: "/api/sessions",
    query: Session.ListQuery,
    response: Session.Page,
    public: true,
    tag: "Sessions",
    summary: "List your conversations",
  },
  create: {
    method: "POST",
    path: "/api/sessions",
    body: Session.CreateInput,
    response: Session.Info,
    public: true,
    tag: "Sessions",
    summary: "Start a conversation",
    status: 201,
  },
  get: {
    method: "GET",
    path: "/api/sessions/:sessionID",
    response: z.object({ session: Session.Info, runs: z.array(Run.Info) }),
    public: true,
    tag: "Sessions",
    summary: "Read a conversation and its runs",
  },
  update: {
    method: "PATCH",
    path: "/api/sessions/:sessionID",
    body: Session.UpdateInput,
    response: Session.Info,
    public: true,
    tag: "Sessions",
    summary: "Rename, pin or archive a conversation",
  },
  tasks: {
    method: "GET",
    path: "/api/sessions/:sessionID/tasks",
    response: TaskList.Info,
    public: true,
    tag: "Sessions",
    summary: "Read a conversation's task list",
    description: "A conversation that never saved a list reads as an empty one at revision 0.",
  },
  /** A person's edit. Answers 409 with the stored list when it changed since `revision`. */
  saveTasks: {
    method: "PUT",
    path: "/api/sessions/:sessionID/tasks",
    body: TaskList.EditInput,
    response: TaskList.Info,
    public: true,
    tag: "Sessions",
    summary: "Edit or clear a conversation's task list",
    description:
      "Send the whole list with the revision you read; an empty objective and no items clears it. " +
      "A 409 carries the current list. The content passes the agent's input guards and known secrets are removed.",
  },
  remove: {
    method: "DELETE",
    path: "/api/sessions/:sessionID",
    public: true,
    tag: "Sessions",
    summary: "Delete a conversation and its runs",
  },
  /**
   * Regenerates an answer or sends an edited message: a new session holding the turns before `runID` starts a run.
   * The source session is kept. Writes made by the replaced turns need approval before the branch repeats them.
   */
  branch: {
    method: "POST",
    path: "/api/sessions/:sessionID/branches",
    body: Session.BranchInput,
    response: z.object({ session: Session.Info, run: Run.Info }),
    public: true,
    tag: "Sessions",
    summary: "Regenerate or edit a turn in a new conversation",
    status: 201,
  },
  /**
   * Uploads a file into the session workspace (raw body, `X-File-Name` header, at most
   * `Artifact.MAX_UPLOAD_BYTES`). Run attachments refer to the returned artifact ID.
   */
  upload: {
    method: "POST",
    path: "/api/sessions/:sessionID/files",
    response: Artifact.Info,
    public: true,
    tag: "Sessions",
    summary: "Upload a file into a conversation",
    description: "The body is the file itself, not a form, with its media type as `Content-Type`.",
    status: 201,
    requestType: "*/*",
    headers: { "X-File-Name": { description: "The URI-encoded file name.", required: true } },
  },
} as const

export const wait = {
  /** Pending requests the caller may answer now. */
  list: {
    method: "GET",
    path: "/api/waits",
    query: Wait.Query,
    response: z.array(Wait.Info),
    public: true,
    tag: "Waits",
    summary: "List the requests waiting for your answer",
  },
  get: {
    method: "GET",
    path: "/api/waits/:waitID",
    response: Wait.Info,
    public: true,
    tag: "Waits",
    summary: "Read a waiting request",
  },
  reply: {
    method: "POST",
    path: "/api/waits/:waitID/reply",
    body: Wait.Reply,
    response: Wait.Info,
    public: true,
    tag: "Waits",
    summary: "Answer a waiting request",
    description: "`action` is one of the request's `actions` and `data` follows its `schema`.",
  },
} as const

export const inbox = {
  list: {
    method: "GET",
    path: "/api/inbox",
    query: Inbox.Query,
    response: Inbox.Page,
    tag: "Inbox",
    summary: "List the caller's inbox",
  },
  count: {
    method: "GET",
    path: "/api/inbox/count",
    response: Inbox.Count,
    tag: "Inbox",
    summary: "Count the caller's waiting inbox items",
  },
  get: {
    method: "GET",
    path: "/api/inbox/:itemID",
    response: Inbox.Info,
    tag: "Inbox",
    summary: "Read one inbox item",
  },
  read: {
    method: "POST",
    path: "/api/inbox/:itemID/read",
    response: Inbox.Info,
    tag: "Inbox",
    summary: "Mark an inbox item read",
  },
} as const

export const permission = {
  list: { method: "GET", path: "/api/permissions", response: z.array(Permission.Request) },
  reply: { method: "POST", path: "/api/permissions/:requestID/reply", body: Permission.ReplyInput },
  rules: { method: "GET", path: "/api/permissions/rules", response: z.array(Permission.SavedRule) },
  forget: { method: "DELETE", path: "/api/permissions/rules/:ruleID" },
} as const
