# Shared projects

Roadmap step 6.5. A conversation used to belong to one person. A project is a second, separate space where
conversations and their files belong to a group.

## Rules

|                       | Rule                                                                                                                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Making                | Anyone signed in makes a project and is its owner.                                                                                                                                                                                           |
| Joining               | An owner adds a person by email. Nobody adds themself. With workspaces enforced, members must be in the project's workspace.                                                                                                                 |
| Leaving               | Anyone leaves, also a closed project; an owner removes others. The last owner stays. Leaving ends all access, including to conversations the person started.                                                                                 |
| Closing               | An owner closes a project. Members keep reading; nothing changes any more. It is not reopened.                                                                                                                                               |
| Conversations         | Started in the project, and never moved in or out. Members read them and their files. Only the person who started one continues, renames or deletes it. A member's regenerated or edited turn is their own conversation in the same project. |
| Private conversations | Unaffected. Joining a project shares nothing that already exists.                                                                                                                                                                            |
| Admins                | As everywhere else: they may read and manage any conversation.                                                                                                                                                                               |
| Agents                | A project lists suggested agents. Each member still needs the right to use one. Personal agents cannot be used.                                                                                                                              |

## What a run may bring into a project

A run acts as the person who sent the message, with their connections and knowledge. Personal memory is not recalled in
a project conversation, so what private conversations taught does not surface there. Knowledge bases and connected
services the agent reads for that person can still appear in its answers, which every member reads.

## How it is enforced

- `project`, `project_member` and `project_session` tables; existing tables are unchanged.
- `apps/server/src/project-guard.ts` holds every route naming a conversation, run or request to the members.
- `Workspaces.mayReadRun`, the session lists, inbox, search, waits and A2A leave out what a person may not read.
- Admission refuses a new message from anyone who may no longer add to the conversation, through every way in.
