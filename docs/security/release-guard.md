# Commit and release guard

Use the personal Git identity for public work. Exclude employer and customer names, domains, internal URLs,
credentials and nonpublic material from code, documentation, commits, PR descriptions and release notes.

## Enable for this clone and its linked worktrees

From the primary checkout in PowerShell, install the hooks outside the checkout:

```powershell
$guard = Join-Path (git rev-parse --path-format=absolute --git-common-dir) 'release-guard'
New-Item -ItemType Directory -Force "$guard/hooks", "$guard/scripts" | Out-Null
Copy-Item .githooks/commit-msg, .githooks/pre-push "$guard/hooks"
Copy-Item scripts/release-guard.mjs "$guard/scripts"
# Replace this synthetic example with private organization identifiers before enabling.
'["Example Organization"]' | Set-Content "$guard/scripts/restricted-terms.json" -Encoding utf8NoBOM
git config --local core.hooksPath "$guard/hooks"
git config --local user.useConfigOnly true
```

The Git common directory keeps the installation and private denylist out of commits and unaffected by checkout
changes. The JSON file is a non-empty array of literal names, domains or internal identifiers. It must never be
committed. Missing or invalid rules block the operation. On Unix, mark the installed hooks executable. Bun and
Git must be on PATH. Review any existing hooks before changing `core.hooksPath`.

The commit hook checks the author, committer, message, changed paths and added content. The push hook checks source
and destination refs, annotated tag metadata and commits not already reachable on the destination remote. It checks
each outgoing commit, so deleting a match in a later commit does not make an earlier outgoing commit safe. A failed
Git inspection blocks the operation. Error messages give the scope or object ID, not the matching content.

These local checks look for configured organization identifiers, not all confidential information. They do not scan
compressed or encoded attachments reliably, undo previous disclosures, or inspect PR and release text submitted
directly to GitHub. Avoid including local paths and sensitive diagnostics in that text. Do not bypass a guard to ship;
remove the content or establish that it is safe before retrying. No published history is rewritten by this setup.
