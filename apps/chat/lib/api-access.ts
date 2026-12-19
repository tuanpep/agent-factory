import { Api } from "@xone/contracts/api";

const { auth, agent, artifact, run, search, session, settings, permission } =
  Api.routes;

/** Every call Chat makes. Building agents, the registry and the ceiling are Studio's, so they are not forwarded. */
const allowed = [
  auth.me,
  auth.login,
  auth.logout,
  auth.sessions,
  auth.revokeSession,
  auth.revokeOtherSessions,
  auth.password,
  auth.reauth,
  auth.mfaEnroll,
  auth.mfaConfirm,
  auth.mfaDisable,
  auth.mfaVerify,
  auth.passkeys,
  auth.passkeyRegisterOptions,
  auth.passkeyRegister,
  auth.passkeyRemove,
  auth.passkeySignInOptions,
  auth.passkeySignIn,
  auth.passkeyMfaOptions,
  auth.passkeyMfaVerify,
  auth.ssoProviders,
  auth.ssoStart,
  auth.ssoCallback,
  auth.identities,
  auth.unlinkIdentity,
  auth.forgotPassword,
  auth.acceptInvite,
  auth.acceptReset,
  agent.list,
  artifact.list,
  run.list,
  run.create,
  run.get,
  run.events,
  run.artifacts,
  run.download,
  run.cancel,
  search.query,
  session.list,
  session.create,
  session.get,
  session.update,
  session.remove,
  settings.preferences,
  settings.updatePreferences,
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
