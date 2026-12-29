"use client";

import type { Auth } from "@xone/contracts/auth";
import { createContext, useContext } from "react";

export type Session = {
  user: Auth.User;
  logout: () => Promise<void>;
  /** Reads the account again after its workspace access changed. */
  refresh?: () => Promise<void>;
};

const AuthContext = createContext<Session | undefined>(undefined);

export const AuthProvider = AuthContext.Provider;

export function useAuth(): Session {
  const value = useContext(AuthContext);
  if (!value) throw new Error("useAuth must be used inside AuthGate");
  return value;
}

export function useOptionalAuth(): Session | undefined {
  return useContext(AuthContext);
}
