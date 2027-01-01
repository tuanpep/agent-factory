export * as ProjectStore from "./project-store"

import type { Project } from "@xone/contracts/project"

export interface MemberRecord {
  projectID: string
  userID: string
  role: Project.Role
  addedAt: string
}

/** A conversation that belongs to a project. A session is linked when it is made, and never moves. */
export interface LinkRecord {
  sessionID: string
  projectID: string
}

export interface Snapshot {
  projects: Project.Info[]
  members: MemberRecord[]
  links: LinkRecord[]
}

export interface Store {
  load(): Promise<Snapshot>
  save(project: Project.Info): Promise<void>
  /** Adds the member or changes their role. */
  putMember(member: MemberRecord): Promise<void>
  removeMember(projectID: string, userID: string): Promise<void>
  link(link: LinkRecord): Promise<void>
  unlink(sessionID: string): Promise<void>
  close(): Promise<void>
}

export function memory(): Store {
  const projects = new Map<string, Project.Info>()
  const members = new Map<string, MemberRecord>()
  const links = new Map<string, LinkRecord>()
  const key = (projectID: string, userID: string) => JSON.stringify([projectID, userID])
  return {
    load: async () =>
      structuredClone({
        projects: [...projects.values()].toSorted((a, b) => a.id.localeCompare(b.id)),
        members: [...members.values()],
        links: [...links.values()],
      }),
    save: async (project) => void projects.set(project.id, structuredClone(project)),
    putMember: async (member) => void members.set(key(member.projectID, member.userID), { ...member }),
    removeMember: async (projectID, userID) => void members.delete(key(projectID, userID)),
    link: async (link) => void (links.has(link.sessionID) || links.set(link.sessionID, { ...link })),
    unlink: async (sessionID) => void links.delete(sessionID),
    close: async () => {},
  }
}
