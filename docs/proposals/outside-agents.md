# Design: an inventory of agents built in other tools

Status: smallest version built (AGE-134). Roadmap step 7.3.

## Goal

An admin sees the agents the company runs elsewhere next to the ones built here.

## Smallest version

Nothing here calls another service. An admin records what runs elsewhere, or imports a list taken from there.

- A record holds a name, the tool it runs in (free text), who answers for it, its purpose, an optional web address and
  whether it is running or stopped. One record per tool and name, whatever their case.
- Admin, "Agent inventory" shows the shared agents built here and the recorded ones in one table, filtered by tool.
  Personal agents are left out.
- Import takes a pasted JSON array or CSV. An entry with the same tool and name is updated with the fields it gives;
  nothing is removed by an import.
- `GET`, `POST`, `PUT`, `DELETE /api/external-agents` and `POST /api/external-agents/import` are admin-only. Each
  change is in the configuration audit by record ID only.
- The address is a link to open by hand. The server never fetches it, and one carrying a user name or password is
  refused. Records hold no credentials.
- A record grants nothing: it cannot be run, approved, paused or budgeted here.

## Later, only if asked

Connectors that read an inventory from a named product. The owner has not said which tools matter, so none is chosen.
Each would need its own credentials, egress approval and a rule for what a sync may overwrite.
