import { z } from "zod";

import { PassCliAuthError } from "../pass-cli/errors.js";
import { PassCliOperationalError, operationalErrorInfo } from "../pass-cli/operational-errors.js";
import { diagnosticErrorSchema } from "./diagnostic-schemas.js";

export function diagnosticResult<T extends z.ZodObject>(schema: T, value: z.input<T>) {
  const structuredContent = schema.parse(value);
  return {
    ...(structuredContent.error ? { isError: true as const } : {}),
    content: [{ type: "text" as const, text: JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function diagnosticError(error: unknown): z.infer<typeof diagnosticErrorSchema> {
  if (error instanceof PassCliAuthError) {
    if (error.code === "AUTH_LOCKED") {
      return {
        code: error.code,
        message: "Proton Pass CLI session is locked.",
        user_action:
          "Run pass-cli session unlock outside MCP using the same session configuration as this server.",
      };
    }
    return {
      code: error.code,
      message: "An active Proton Pass CLI session is required.",
      user_action:
        "Run pass-cli login outside MCP using the same session configuration as this server.",
    };
  }
  if (error instanceof PassCliOperationalError) return operationalErrorInfo(error.code);
  if (error instanceof SyntaxError || error instanceof z.ZodError) {
    return {
      code: "INVALID_RESPONSE",
      message: "The Proton Pass CLI returned an invalid response.",
    };
  }
  return { code: "CLI_ERROR", message: "Unable to complete the Proton Pass CLI check." };
}
