import { z } from "zod";

import type { PassCliRunner } from "../pass-cli/runner.js";
import { diagnosticError, diagnosticResult } from "./diagnostic-result.js";
import {
  checkSessionOutputSchema,
  userProfileSchema,
  viewUserInfoOutputSchema,
} from "./diagnostic-schemas.js";

// Validate the common info fields without requiring user identity for PAT/agent sessions.
const sessionInfoSchema = z.object({
  id: z.string().min(1),
  release_track: z.string(),
  session_has_lock: z.boolean(),
});

export async function checkSessionHandler(passCli: PassCliRunner) {
  try {
    const { stdout } = await passCli(["info", "--output", "json"]);
    sessionInfoSchema.parse(JSON.parse(stdout));
    return diagnosticResult(checkSessionOutputSchema, { status: "authenticated" });
  } catch (error) {
    const failure = diagnosticError(error);
    const status =
      failure.code === "AUTH_LOCKED"
        ? "locked"
        : failure.code === "AUTH_REQUIRED" || failure.code === "AUTH_EXPIRED"
          ? "unauthenticated"
          : "error";
    return diagnosticResult(checkSessionOutputSchema, { status, error: failure });
  }
}

export async function viewUserInfoHandler(passCli: PassCliRunner) {
  try {
    const { stdout } = await passCli(["user", "info", "--output", "json"]);
    const profile = userProfileSchema.parse(JSON.parse(stdout));
    return diagnosticResult(viewUserInfoOutputSchema, { profile });
  } catch (error) {
    return diagnosticResult(viewUserInfoOutputSchema, {
      profile: null,
      error: diagnosticError(error),
    });
  }
}
