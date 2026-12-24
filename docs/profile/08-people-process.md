# People and process

- Repository guidance puts API shapes in contracts, engine behavior in the agent package, configuration storage and compilation in the builder, and thin wiring in apps. It documents root lint/typecheck and tests and a conventional-commit convention. [confirmed: AGENTS.md:8-33; AGENTS.md:66-78]
- Check the [proposal index](../README.md) for decisions and designs. Verify behavior against source.
- The tracked-file survey did not find CODEOWNERS or a workflow under `.github/`; that does not rule out organization-wide review or CI elsewhere. [confirmed: run git ls-files for CODEOWNERS and .github paths, 2026-12-15]
- Start ownership discussions with the product owner for scope, maintainers for engine/builder decisions, and deployment operators for storage and recovery. Named ownership, review gates and release policy are not established here. [unknown: Q-007]
