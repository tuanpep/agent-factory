import { readFileSync } from "node:fs"

function loadRules() {
  const terms = JSON.parse(readFileSync(new URL("./restricted-terms.json", import.meta.url), "utf8"))
  if (!Array.isArray(terms) || terms.length === 0 || terms.some((term) => typeof term !== "string" || !term.trim())) {
    throw new Error("missing or invalid local denylist")
  }
  return terms.map((term) => new RegExp(term.trim().split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s._-]*"), "i"))
}

let restricted

function check(value, context) {
  if (restricted.some((rule) => rule.test(value.replaceAll("\0", "")))) {
    throw new Error(`restricted organization information in ${context}`)
  }
}

function git(...args) {
  const result = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`could not inspect ${args[0]}`)
  return result.stdout.toString()
}

function addedContent(args, context) {
  check(git("diff", "--name-only", "--no-renames", "--diff-filter=ACMRT", "-z", ...args), `${context} paths`)
  const patch = git("diff", "--no-ext-diff", "--no-textconv", "--text", "--no-renames", "--unified=0", ...args)
  let inHunk = false
  const added = []
  for (const line of patch.split("\n")) {
    if (line.startsWith("diff --git ")) inHunk = false
    if (line.startsWith("@@ ")) inHunk = true
    if (inHunk && line.startsWith("+")) added.push(line.slice(1))
  }
  check(added.join("\n"), context)
}

function commit(message) {
  check(git("var", "GIT_AUTHOR_IDENT"), "commit author")
  check(git("var", "GIT_COMMITTER_IDENT"), "commit committer")
  check(readFileSync(message, "utf8"), "commit message")
  addedContent(["--cached"], "staged changes")
}

function push(remote) {
  const rows = readFileSync(0, "utf8").trim().split(/\r?\n/).filter(Boolean)
  const tips = rows.map((row) => row.split(/\s+/)[1]).filter((oid) => !/^0+$/.test(oid))
  if (tips.length === 0) return
  for (const row of rows) {
    const [sourceRef, tip, destinationRef] = row.split(/\s+/)
    if (/^0+$/.test(tip)) continue
    check(sourceRef, "source ref")
    check(destinationRef, "destination ref")
    const object = git("cat-file", "-t", tip).trim()
    if (object === "tag") check(git("cat-file", "-p", tip), `tag ${tip} metadata`)
    git("rev-parse", "--verify", `${tip}^{commit}`)
  }
  const published = git("ls-remote", "--refs", "--", remote).trim().split(/\r?\n/).filter(Boolean).map((row) => row.split("\t")[0])
  const history = git("rev-list", "--ignore-missing", ...tips, "--not", ...published).trim().split(/\r?\n/).filter(Boolean)
  const emptyTree = git("hash-object", "-t", "tree", "--stdin").trim()
  for (const oid of history) {
    check(git("show", "-s", "--format=%an%n%ae%n%cn%n%ce%n%B", oid), `commit ${oid} metadata`)
    const parent = git("show", "-s", "--format=%P", oid).trim().split(" ")[0]
    addedContent([parent || emptyTree, oid], `commit ${oid} changes`)
  }
}

try {
  try {
    restricted = loadRules()
  } catch {
    throw new Error("missing or invalid local denylist")
  }
  const [, , mode, arg] = process.argv
  if (mode === "commit" && arg) commit(arg)
  else if (mode === "push" && arg) push(arg)
  else throw new Error("invalid hook arguments")
} catch (error) {
  console.error(`Release guard: ${error.message}. Commit or push blocked.`)
  process.exitCode = 1
}
