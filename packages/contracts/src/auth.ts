export * as Auth from "./auth"

import { z } from "zod"

import { Id } from "./id"

/** Password inputs are capped so an attacker cannot send huge strings to argon2. */
const PASSWORD_MAX_LENGTH = 256

export const Role = z.enum(["admin", "contributor"])
export type Role = z.infer<typeof Role>

export const User = z.object({
  id: Id.User,
  email: z.string(),
  name: z.string(),
  role: Role,
  disabled: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type User = z.infer<typeof User>

export const Actor = z.object({
  id: Id.User,
  email: z.string(),
  name: z.string(),
  role: Role,
})
export type Actor = z.infer<typeof Actor>

export const LoginInput = z.object({
  email: z.string().min(1),
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
})
export type LoginInput = z.infer<typeof LoginInput>

export const CreateUserInput = z.object({
  email: z.string().min(1),
  name: z.string().min(1),
  role: Role,
  password: z.string().min(12).max(PASSWORD_MAX_LENGTH),
})
export type CreateUserInput = z.infer<typeof CreateUserInput>

export const UpdateUserInput = z.object({
  name: z.string().min(1).optional(),
  role: Role.optional(),
  disabled: z.boolean().optional(),
})
export type UpdateUserInput = z.infer<typeof UpdateUserInput>

export const PasswordInput = z.object({
  currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  newPassword: z.string().min(12).max(PASSWORD_MAX_LENGTH),
})
export type PasswordInput = z.infer<typeof PasswordInput>

export const ResetPasswordInput = z.object({
  password: z.string().min(12).max(PASSWORD_MAX_LENGTH),
})
export type ResetPasswordInput = z.infer<typeof ResetPasswordInput>

export const TokenResult = z.object({
  token: z.string().min(1),
  expiresAt: z.string(),
  user: User,
})
export type TokenResult = z.infer<typeof TokenResult>

/** Public view of an authenticated session. Tokens and token hashes are never returned; `id` is opaque. */
export const Session = z.object({
  id: z.string().min(1),
  createdAt: z.string(),
  lastSeenAt: z.string(),
  expiresAt: z.string(),
  idleExpiresAt: z.string(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
})
export type Session = z.infer<typeof Session>
