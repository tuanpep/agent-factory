# People and process

- Repository guidance puts API shapes in contracts, engine behavior in the agent package, configuration storage and compilation in the builder, and thin wiring in apps. It documents root lint/typecheck and tests and a conventional-commit convention. [confirmed: AGENTS.md:8-33; AGENTS.md:66-78]
- Recorded decisions and designs live under `docs/proposals/`; they should be checked against source before being used to describe behavior. [confirmed: docs/proposals/api-service.md:1-19; docs/proposals/agent-builder-storage.md:1-27; docs/proposals/resumable-runs.md:1-21]
- The tracked-file survey did not find CODEOWNERS or a workflow under `.github/`; that does not rule out organization-wide review or CI elsewhere. [confirmed: run git ls-files for CODEOWNERS and .github paths, 2026-12-15]
- Start ownership discussions with the product owner for scope, maintainers for engine/builder decisions, and deployment operators for storage and recovery. Named ownership, review gates and release policy are not established here. [unknown: Q-007]
