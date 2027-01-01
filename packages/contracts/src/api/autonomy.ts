export * as AutonomyRoutes from "./autonomy"

import { AgentRecord } from "../agent-record"
import { Autonomy } from "../autonomy"
import { Portfolio } from "../portfolio"

export const autonomy = {
  status: { method: "GET", path: "/api/agents/:agentID/autonomy", response: Autonomy.Status },
  /** Ends probation. An admin who neither owns nor backs the agent, and only with enough history. */
  graduate: { method: "POST", path: "/api/agents/:agentID/autonomy/graduate", response: AgentRecord.Info },
  /** Lets one reversible action run unasked. An admin who neither owns nor backs the agent. */
  grant: {
    method: "POST",
    path: "/api/agents/:agentID/autonomy/grants",
    body: Autonomy.GrantInput,
    response: Autonomy.Grant,
  },
  revoke: { method: "DELETE", path: "/api/agents/:agentID/autonomy/grants/:grantID" },
  /** Reports that an action had to be undone. Over the limit, the right is taken back at once. */
  report: {
    method: "POST",
    path: "/api/agents/:agentID/autonomy/reversals",
    body: Autonomy.ReversalInput,
    response: Autonomy.Reversal,
  },
} as const

export const portfolio = {
  /** Adoption, quality and value of every shared agent. Admins only. */
  get: { method: "GET", path: "/api/portfolio", query: Portfolio.Query, response: Portfolio.Report },
  /** Forecast and real cost of each published version. */
  costs: { method: "GET", path: "/api/agents/:agentID/costs", response: Portfolio.AgentCosts },
} as const
