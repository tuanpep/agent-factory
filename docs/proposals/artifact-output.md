# Agent output belongs in MinIO, not in `workspace/`

**Status:** Draft for approval · **Snapshot:** 2026-12-15, working tree based on `61d758d`

**Decision requested:** Approve moving `write_file` output to MinIO and showing downloadable files in Chat. Keep local workspace inputs and long-term notes unchanged in this release. The project maintainer should approve this scope before implementation; no calendar deadline is set.

## What happens today

[`write_file`](../../packages/tools/src/files.ts) writes or overwrites a local text file. Compose [mounts the checkout's `workspace/`](../../docker-compose.yml) into the server, so a generated report can appear in the Git working tree. [`save_note`](../../packages/tools/src/notes.ts) also writes locally, but its purpose is memory across runs, not a downloadable deliverable. The server already [opens a MinIO-backed file store](../../apps/server/src/main.ts) for [skill attachments](../../packages/builder/src/builder.ts).

## What users get

- Ask for `report.md`; approve the same `write_file` request when policy requires it. Once saved, Chat shows **report.md · Download** under the producing run, including after a reload. A file saved before the run later fails or is cancelled remains downloadable.
- `write_file` keeps its name, `filename`/`content` arguments, filename-based permission checks, and 100,000-byte limit. Each distinct call creates a new artifact instead of overwriting a file. The tool returns the artifact ID and display name, never an object key or a public URL.
- `list_files` lists local inputs and ready artifacts from the current run separately. `read_file` accepts exactly one selector: `filename` for a local input or `artifactID` for a ready artifact from the same run. The model schema uses `null` for the unused selector; existing filename-only calls still work. Apply the existing `read_file` permission policy to the filename or artifact ID, respectively. Knowing an ID does not grant another run access. Chat keeps downloads with the run that produced them; child-run outputs stay with that child run.
- V1 is text and download only. No binary generation, HTML preview, shared links, conversation-wide file editing, or automatic migration. Long-term notes and third-party tool side effects are out of scope.

## Storage and download contract

| Owner | Responsibility |
| --- | --- |
| `@xone/tools` | Bind the existing files pack to an injected artifact storage interface. Validate a plain display filename (no separators, controls, `.` or `..`); never use it as an object key. Preserve the local path sandbox for inputs. |
| `@xone/builder` | Own the artifact service and a PostgreSQL metadata adapter. Reuse the existing MinIO adapter under `artifacts/<runID>/<artifactID>`; leave `skills/` untouched. Allocate IDs server-side. |
| `@xone/contracts` / server | Define `GET /api/runs/:runID/artifacts` and `GET /api/runs/:runID/artifacts/:artifactID/download`. Resolve by both IDs; never accept a raw key. The list returns `{id, filename, mediaType, sizeBytes, createdAt}` per ready artifact. |
| Chat | Add both routes to the [proxy allowlist](../../apps/chat/lib/api-access.ts). Load the list when opening a run; refresh it on completion of `write_file` and after event reconnect or run completion. Build download links from IDs returned by the API, not from model text. |

### A file is visible only after its bytes are stored

1. The engine checks permission before executing the tool, as it does today. Record a **pending** row with the run, tool execution identity, artifact ID, display filename, media type, size, content digest, and server timestamp. [`Tool.Context`](../../packages/agent/src/tool.ts) already carries `runID` and `callID`; implementation must verify whether call IDs are unique across steps and add the step to the execution identity if needed. A retry with the same identity but different bytes is a conflict, not an overwrite.
2. The artifact service writes the bytes to MinIO, then marks the row **ready**. Only ready rows are visible, and the tool reports success only after the row is ready. A ready artifact remains visible if the engine dies before it records the tool result. Bound service retries by the write deadline: the same execution and bytes reuse the same ID; a retry of a ready write returns that ID without uploading again. A storage failure is a tool error; never fall back to disk.
3. The current engine [does not rerun interrupted calls on resume](../../packages/agent/src/loop.ts). After the write deadline plus a grace period, cleanup atomically marks stale pending rows abandoned. An abandoned row cannot become ready; any retry returns an error. Cleanup deletes the object, retries failed deletes, and periodically checks abandoned keys again in case a timed-out upload lands after deletion. Missing bytes or an unavailable MinIO on download is a storage error, not a successful empty file.

### Downloads go through the app, not a public bucket

Keep the bucket private. The server fetches bytes with its storage credentials and returns an attachment with an encoded filename, `application/octet-stream`, `X-Content-Type-Options: nosniff`, and `Cache-Control: no-store`. A mismatched run/artifact pair returns 404. This checks that the artifact belongs to the requested run, **not** that the caller owns the run: authenticated accounts still share runs and artifacts in this version ([AGENTS.md](../../AGENTS.md)). Keep it local or behind trusted access; require per-user run/artifact ownership checks before sharing beyond a trusted team. Do not render generated content inline or log it. MinIO replaces the filesystem copy, not the existing tool-call transcript: [`tool.called` stores arguments](../../packages/contracts/src/event.ts), so generated text can still appear in run history. Redacting that history is a separate change.

## Roll out without moving or deleting existing files

1. Add the metadata migration, MinIO write path, and download routes. Verify against real PostgreSQL and MinIO: a rejected write creates nothing; an approved write survives a server restart; two same-name writes stay separate; an ID from a different run cannot be downloaded through this run; MinIO or database failures produce no false success; interruption and cleanup leave no visible partial artifact. Assert that `write_file` does not change the local workspace.
2. Ship the new server with artifact writes disabled: `write_file` returns an explicit tool error instead of writing locally. Ship the Chat download cards, then enable MinIO writes. Test that the card appears live, survives reload, and downloads exact bytes. Leave existing files where they are: the checkout does not reliably identify who created them or which run owns them. Roll back by disabling new writes again while keeping list/download access.
3. Keep ready artifacts by default until retention is agreed. The operator and project maintainer must set the retention or quota policy before broader deployment. Do not expire objects independently of metadata. Track stored bytes, write failures, pending age and cleanup failures, and missing objects for ready rows; log IDs and error categories, not file names or bodies.

## Alternatives considered

- **Move the workspace mount outside the checkout.** A smaller change that keeps today's local editing behavior, but it does not give Chat durable, run-linked downloads or use MinIO for output.
- **List MinIO objects by run prefix without a database index.** Fewer moving parts, but uploads become visible before the service marks them ready, and pending writes and cleanup are harder to track. The metadata row gives the app one place to decide what is visible, at the cost of a migration and a cleanup job.
