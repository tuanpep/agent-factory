export * as TeamViewRoutes from "./team-view"

import { TeamView } from "../team-view"

export const teamView = {
  led: { method: "GET", path: "/api/team-view", response: TeamView.Led },
  get: { method: "GET", path: "/api/team-view/:teamID", query: TeamView.Query, response: TeamView.Overview },
  review: {
    method: "POST",
    path: "/api/team-view/:teamID/reviews",
    body: TeamView.ReviewInput,
    response: TeamView.Review,
  },
} as const
