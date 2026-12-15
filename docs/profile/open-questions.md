# Open questions

## Product owner and users

| ID | Question | Why it matters | Status |
|---|---|---|---|
| Q-001 | Who are the intended users and paying or sponsoring teams? | Separates internal experimentation from commitments to customers. | Open |
| Q-002 | Which workflow should ship first, and what metric or contract defines success? | Gives builders a testable outcome and keeps examples from becoming implicit promises. | Open |
| Q-010 | Which proposal phases, including flight booking or cloud deployment, are approved and funded? | Distinguishes a roadmap from exploratory design notes. | Open |

## Maintainers and security

| ID | Question | Why it matters | Status |
|---|---|---|---|
| Q-003 | Is the deployment single-user or shared, and who may build agents, view third-party runs, and approve actions? | Determines the identity, tenancy and authorization boundary. | Open |
| Q-004 | Which data may enter prompts, tool traces, skill uploads and the workspace, and what retention and audit rules apply? | Determines whether the current storage and access model is suitable. | Open |
| Q-007 | Who owns each surface and approves changes, and where do CI and releases run? | Gives incidents and breaking changes a clear decision path. | Open |

## Operations

| ID | Question | Why it matters | Status |
|---|---|---|---|
| Q-005 | Which environments exist, who monitors them, and how do operators deploy or roll back a migration? | Affects whether the Compose setup is enough and how upgrades are handled. | Open |
| Q-006 | What recovery targets apply, and how are PostgreSQL, skill objects and workspace files backed up and restored together? | Helps avoid a restore with mismatched metadata and files. | Open |

## Finance and legal

| ID | Question | Why it matters | Status |
|---|---|---|---|
| Q-008 | Who pays for provider calls, storage, hosting, external tools and support, and at what usage? | A token limit does not establish affordability. | Open |
| Q-009 | What license and distribution rights apply to the project and its dependencies? | Determines whether and how the project can be shared. | Open |
