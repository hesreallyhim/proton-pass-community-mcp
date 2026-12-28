import { z } from "zod";

import { OPERATIONAL_ERROR_CODES } from "../pass-cli/operational-errors.js";

export const diagnosticInputSchema = z.strictObject({});

export const diagnosticErrorSchema = z.object({
  code: z.enum([
    "AUTH_REQUIRED",
    "AUTH_EXPIRED",
    "AUTH_LOCKED",
    "INVALID_RESPONSE",
    ...OPERATIONAL_ERROR_CODES,
  ]),
  message: z.string(),
  user_action: z.string().optional(),
});

export const checkSessionOutputSchema = z
  .object({
    status: z.enum(["authenticated", "unauthenticated", "locked", "error"]),
    error: diagnosticErrorSchema.optional(),
  })
  .refine((value) => (value.status === "authenticated") === (value.error === undefined));

const nonnegativeInteger = z.number().int().nonnegative();

export const userProfileSchema = z.object({
  email: z.string(),
  plan: z.string(),
  subscription_end: nonnegativeInteger.nullable(),
  vault_limit: nonnegativeInteger.nullable(),
  alias_limit: nonnegativeInteger.nullable(),
  totp_limit: nonnegativeInteger.nullable(),
  storage_used: nonnegativeInteger,
  storage_quota: nonnegativeInteger,
  session_lock_after_seconds: nonnegativeInteger.nullable(),
});

export const viewUserInfoOutputSchema = z
  .object({
    profile: userProfileSchema.nullable(),
    error: diagnosticErrorSchema.optional(),
  })
  .refine((value) => (value.profile !== null) === (value.error === undefined));

const versionErrorSchema = diagnosticErrorSchema.extend({
  code: z.enum(["CLI_NOT_FOUND", "CLI_NOT_EXECUTABLE", "CLI_ERROR", "INVALID_RESPONSE"]),
});

export const checkCliVersionOutputSchema = z
  .object({
    detected_version: z.string().nullable(),
    baseline_version: z.string(),
    assessment: z.enum(["equal", "compatible", "possibly_incompatible"]).nullable(),
    allow_version_drift: z.boolean(),
    error: versionErrorSchema.optional(),
  })
  .refine((value) =>
    value.error === undefined
      ? value.detected_version !== null && value.assessment !== null
      : value.detected_version === null && value.assessment === null,
  );
