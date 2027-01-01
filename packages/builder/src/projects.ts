export * as Projects from "./projects"

import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Project } from "@xone/contracts/project"

import { Access } from "./access"
import type { AuditStore } from "./audit-store"
import { Hash } from "./hash"
import type { ProjectStore } from "./project-store"

/** What a conversation in a project is to one person. */
export interface Standing {
  projectID: string
  /** Only members read it. */
  member: boolean
  /** Nothing in a closed project changes. */
  closed: boolean
}

/** Enough of a run to find the conversation it belongs to. */
export interface RunRef {
  id: string
  sessionID?: string | null
  parentRunID?: string | null
}

export interface Deps {
  store: ProjectStore.Store
  audit: AuditStore.Store
  run: (runID: string) => Promise<RunRef | undefined>
}

export class LastOwnerError extends Error {
  override name = "LastOwnerError"
  constructor() {
    super("A project keeps at least one owner. Add another owner first, or close the project.")
  }
}

export type Service = ReturnType<typeof create>

/**
 * Shared projects. Who reads what is answered from a snapshot that `refresh` reads again, which the server does before
 * each request, so a removal on another process counts at once.
 */
export function create(deps: Deps) {
  let projects = new Map<string, Project.Info>()
  let members = new Map<string, Map<string, ProjectStore.MemberRecord>>()
  let links = new Map<string, string>()
  /** The conversation of a delegated run, which its root run names. A run's parent never changes. */
  const roots = new Map<string, string | null>()

  async function refresh() {
    const snapshot = await deps.store.load()
    projects = new Map(snapshot.projects.map((project) => [project.id, project]))
    members = new Map(snapshot.projects.map((project) => [project.id, new Map()]))
    snapshot.members.forEach((member) => members.get(member.projectID)?.set(member.userID, member))
    links = new Map(snapshot.links.map((link) => [link.sessionID, link.projectID]))
  }

  function standing(sessionID: string, userID: string): Standing | undefined {
    const projectID = links.get(sessionID)
    if (projectID === undefined) return undefined
    return {
      projectID,
      member: members.get(projectID)?.has(userID) ?? false,
      closed: projects.get(projectID)?.closedAt !== null,
    }
  }

  const sessionOf = (run: RunRef) => run.sessionID ?? roots.get(run.id) ?? roots.get(run.parentRunID ?? "") ?? undefined

  /** Learns which conversation delegated runs belong to, which `runStanding` then answers from. */
  async function index(runs: Iterable<RunRef>) {
    if (!links.size) return
    for (const run of runs) {
      if (run.sessionID || roots.has(run.id)) continue
      let parent = run.parentRunID
      let sessionID: string | null = null
      while (parent && !sessionID) {
        const found: RunRef | undefined = await deps.run(parent)
        sessionID = found?.sessionID ?? roots.get(parent) ?? null
        parent = found?.parentRunID
      }
      roots.set(run.id, sessionID)
    }
  }

  function runStanding(run: RunRef, userID: string) {
    const sessionID = sessionOf(run)
    return sessionID === undefined ? undefined : standing(sessionID, userID)
  }

  const audit = (type: `config.project.${string}`, actor: Auth.Actor, target: string, state: unknown) =>
    deps.audit.appendConfig({
      type: type as "config.project.created",
      actor: actor.id,
      target,
      version: null,
      hash: Hash.sha256(state),
    })

  const owners = (projectID: string) =>
    [...(members.get(projectID)?.values() ?? [])].filter((member) => member.role === "owner")

  return {
    refresh,
    any: () => links.size > 0,
    standing,
    runStanding,
    index,
    /** Whether this is a project conversation the person is not part of, which admins see as they see any. */
    hides(sessionID: string, actor: Access.Person) {
      return !Access.isAdmin(actor) && standing(sessionID, actor.id)?.member === false
    },
    /** Leaves out the runs of project conversations the person is not part of. */
    async readable<T extends RunRef>(runs: readonly T[], actor: Access.Person): Promise<T[]> {
      await index(runs)
      return runs.filter((run) => Access.isAdmin(actor) || runStanding(run, actor.id)?.member !== false)
    },
    /** Whether a run's answer is read by others than the person it runs for. */
    async shared(runID: string) {
      await refresh()
      const run = await deps.run(runID)
      if (!run) return false
      await index([run])
      const sessionID = sessionOf(run)
      return sessionID !== undefined && links.has(sessionID)
    },
    /** The conversations this person must not find in their own lists. */
    hiddenSessions(actor: Access.Person) {
      if (Access.isAdmin(actor)) return []
      return [...links].flatMap(([sessionID, projectID]) => (members.get(projectID)?.has(actor.id) ? [] : [sessionID]))
    },
    sessions: (projectID: string) => [...links].flatMap(([sessionID, id]) => (id === projectID ? [sessionID] : [])),
    /** Conversations of every project the person is a member of. */
    memberSessions(userID: string) {
      return [...links].flatMap(([sessionID, projectID]) => (members.get(projectID)?.has(userID) ? [sessionID] : []))
    },
    project: (projectID: string) => projects.get(projectID),
    role: (projectID: string, userID: string) => members.get(projectID)?.get(userID)?.role,
    members: (projectID: string) =>
      [...(members.get(projectID)?.values() ?? [])].toSorted((a, b) => a.userID.localeCompare(b.userID)),
    /** The projects a person is a member of, oldest first. */
    list: (userID: string) => [...projects.values()].filter((project) => members.get(project.id)?.has(userID)),

    async create(input: Omit<Project.Info, "id" | "createdBy" | "createdAt" | "closedAt">, actor: Auth.Actor) {
      const at = new Date().toISOString()
      const project: Project.Info = {
        ...input,
        id: Id.create("project") as Project.Info["id"],
        createdBy: actor.id as Project.Info["createdBy"],
        createdAt: at,
        closedAt: null,
      }
      await deps.store.save(project)
      await deps.store.putMember({ projectID: project.id, userID: actor.id, role: "owner", addedAt: at })
      await audit("config.project.created", actor, project.id, project)
      await refresh()
      return project
    },
    async update(project: Project.Info, input: Project.UpdateInput, actor: Auth.Actor) {
      const next = { ...project, ...input }
      await deps.store.save(next)
      await audit("config.project.updated", actor, project.id, next)
      await refresh()
    },
    async close(project: Project.Info, actor: Auth.Actor) {
      if (project.closedAt !== null) return
      const next = { ...project, closedAt: new Date().toISOString() }
      await deps.store.save(next)
      await audit("config.project.closed", actor, project.id, next)
      await refresh()
    },
    async addMember(projectID: string, userID: string, role: Project.Role, actor: Auth.Actor) {
      await refresh()
      const current = members.get(projectID)?.get(userID)
      if (current?.role === "owner" && role !== "owner" && owners(projectID).length === 1) throw new LastOwnerError()
      const member = { projectID, userID, role, addedAt: current?.addedAt ?? new Date().toISOString() }
      await deps.store.putMember(member)
      await audit("config.project.member_added", actor, projectID, { userID, role })
      await refresh()
    },
    async removeMember(projectID: string, userID: string, actor: Auth.Actor) {
      await refresh()
      const current = members.get(projectID)?.get(userID)
      if (!current) return false
      if (current.role === "owner" && owners(projectID).length === 1) throw new LastOwnerError()
      await deps.store.removeMember(projectID, userID)
      await audit("config.project.member_removed", actor, projectID, { userID })
      await refresh()
      return true
    },
    /** A deleted account is a member of nothing, even a project it owned alone. An admin can add a new owner. */
    async removeUser(userID: string) {
      await refresh()
      for (const [projectID, people] of members)
        if (people.has(userID)) await deps.store.removeMember(projectID, userID)
      await refresh()
    },
    async link(sessionID: string, projectID: string) {
      await deps.store.link({ sessionID, projectID })
      links.set(sessionID, projectID)
    },
    async unlink(sessionID: string) {
      await deps.store.unlink(sessionID)
      links.delete(sessionID)
    },
  }
}
