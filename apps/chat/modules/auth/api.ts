"use client";

import { Api } from "@xone/contracts/api";
import type { Auth } from "@xone/contracts/auth";
import { Client } from "@xone/contracts/client";
import { ErrorBody } from "@xone/contracts/error";
import type { z } from "zod";

type Route = { method: string; path: string };
type Init = { body?: unknown };

/**
 * Calls the MFA, passkey and step-up auth routes through the app's session fetch wrapper.
 * Keep in step with `packages/contracts/src/api/identity.ts`; these methods live here because the
 * claimed app paths do not include the shared contracts client.
 */
export function authMethods(doFetch: typeof fetch) {
  async function send(route: Route, init: Init = {}) {
    const response = await doFetch(Api.path(route.path), {
      method: route.method,
      headers:
        init.body === undefined
          ? undefined
          : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (response.ok) return response;
    const body = ErrorBody.Info.safeParse(
      await response.json().catch(() => undefined),
    );
    throw new Client.Error(
      response.status,
      body.success
        ? body.data.error.message
        : `${response.status} ${response.statusText}`,
      body.success ? body.data.error.fields : undefined,
      body.success ? body.data.error.current : undefined,
    );
  }

  async function read<T>(
    route: Route,
    init: Init,
    schema: z.ZodType<T>,
  ): Promise<T> {
    return schema.parse(await (await send(route, init)).json());
  }

  return {
    reauth: (input: Auth.ReauthInput) =>
      read(
        Api.routes.auth.reauth,
        { body: input },
        Api.routes.auth.reauth.response,
      ),
    mfaEnroll: () =>
      read(Api.routes.auth.mfaEnroll, {}, Api.routes.auth.mfaEnroll.response),
    mfaConfirm: (input: Auth.MfaCodeInput) =>
      read(
        Api.routes.auth.mfaConfirm,
        { body: input },
        Api.routes.auth.mfaConfirm.response,
      ),
    mfaDisable: async (input: Auth.MfaCodeInput) => {
      await send(Api.routes.auth.mfaDisable, { body: input });
    },
    mfaVerify: (input: Auth.MfaVerifyInput) =>
      read(
        Api.routes.auth.mfaVerify,
        { body: input },
        Api.routes.auth.mfaVerify.response,
      ),
    passkeys: () =>
      read(Api.routes.auth.passkeys, {}, Api.routes.auth.passkeys.response),
    passkeyRegisterOptions: () =>
      read(
        Api.routes.auth.passkeyRegisterOptions,
        {},
        Api.routes.auth.passkeyRegisterOptions.response,
      ),
    passkeyRegister: (input: Auth.PasskeyRegistrationInput) =>
      read(
        Api.routes.auth.passkeyRegister,
        { body: input },
        Api.routes.auth.passkeyRegister.response,
      ),
    passkeyRemove: async (credentialID: string) => {
      await send(Api.routes.auth.passkeyRemove, { body: { credentialID } });
    },
    passkeySignInOptions: (
      input: Auth.PasskeySignInOptionsInput = { method: "cookie" },
    ) =>
      read(
        Api.routes.auth.passkeySignInOptions,
        { body: input },
        Api.routes.auth.passkeySignInOptions.response,
      ),
    passkeySignIn: (input: Auth.PasskeySignInInput) =>
      read(
        Api.routes.auth.passkeySignIn,
        { body: input },
        Api.routes.auth.passkeySignIn.response,
      ),
    passkeyMfaOptions: (input: Auth.PasskeyMfaOptionsInput) =>
      read(
        Api.routes.auth.passkeyMfaOptions,
        { body: input },
        Api.routes.auth.passkeyMfaOptions.response,
      ),
    passkeyMfaVerify: (input: Auth.PasskeyMfaVerifyInput) =>
      read(
        Api.routes.auth.passkeyMfaVerify,
        { body: input },
        Api.routes.auth.passkeyMfaVerify.response,
      ),
  };
}
