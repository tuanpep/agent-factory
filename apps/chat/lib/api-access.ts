import { Api } from "@xone/contracts/api";

const { agent, run, session, permission } = Api.routes;

/** Every call Chat makes. Building agents, the registry and the ceiling are Studio's, so they are not forwarded. */
const allowed = [
  agent.list,
  run.list,
  run.create,
  run.get,
  run.events,
  run.artifacts,
  run.download,
  run.cancel,
  session.list,
  session.create,
  session.get,
  permission.reply,
  permission.rules,
  permission.forget,
].map((route) => ({
  method: route.method,
  pattern: new RegExp(`^${route.path.replace(/:\w+/g, "[\\w-]+")}$`),
}));

export const isAllowed = (method: string, pathname: string) =>
  allowed.some(
    (route) => route.method === method && route.pattern.test(pathname),
  );
