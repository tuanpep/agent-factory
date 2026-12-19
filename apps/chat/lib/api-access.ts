import { Api } from "@xone/contracts/api";

const {
  auth,
  agent,
  artifact,
  run,
  search,
  session,
  settings,
  permission,
  memory,
} = Api.routes;

/** Every call Chat makes. Building agents, the registry and the ceiling are Studio's, so they are not forwarded. */
const allowed = [
  auth.me,
  auth.login,
  auth.token,
  auth.logout,
  auth.password,
  agent.list,
  artifact.list,
  run.list,
  run.create,
  run.get,
  run.events,
  run.artifacts,
  run.download,
  run.cancel,
  run.input,
  search.query,
  session.list,
  session.create,
  session.get,
  session.update,
  session.remove,
  session.upload,
  settings.preferences,
  settings.updatePreferences,
  permission.reply,
  permission.rules,
  permission.forget,
  memory.list,
  memory.remove,
].map((route) => ({
  method: route.method,
  pattern: new RegExp(`^${route.path.replace(/:\w+/g, "[\\w-]+")}$`),
}));

export const isAllowed = (method: string, pathname: string) =>
  allowed.some(
    (route) => route.method === method && route.pattern.test(pathname),
  );
