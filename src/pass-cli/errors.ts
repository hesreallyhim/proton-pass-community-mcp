import { cliErrorFrames } from "./error-frames.js";

export type PassCliAuthErrorCode = "AUTH_REQUIRED" | "AUTH_EXPIRED" | "AUTH_LOCKED";

const AUTH_ERROR_INFO = {
  AUTH_REQUIRED: {
    command: "pass-cli login",
    description: "Proton Pass authentication is required.",
  },
  AUTH_EXPIRED: {
    command: "pass-cli login",
    description: "Proton Pass session expired.",
  },
  AUTH_LOCKED: {
    command: "pass-cli session unlock",
    description: "Proton Pass session is locked.",
  },
} satisfies Record<PassCliAuthErrorCode, { command: string; description: string }>;

const AUTH_REQUIRED_PHRASES = [
  "not logged in",
  "no active session",
  "please login",
  "please log in",
  "requires an authenticated client",
  "this operation requires an authenticated client",
  "authentication required",
  "unauthorized",
];

const AUTH_EXPIRED_PHRASES = ["session expired", "expired session"];

export class PassCliAuthError extends Error {
  readonly name = "PassCliAuthError";
  readonly retryable = true;
  readonly userAction: string;

  constructor(
    readonly code: PassCliAuthErrorCode,
    readonly details?: string,
  ) {
    const { command, description } = AUTH_ERROR_INFO[code];
    super(
      `[${code}] ${description} Authentication is user-managed outside MCP. ` +
        "Do not provide credentials, OTP codes, or keys to the model. " +
        `Run "${command}" in your terminal and retry.`,
    );
    this.userAction = `Run "${command}" outside MCP, then retry this tool.`;
  }
}

export function classifyPassCliAuthErrorText(text: string): PassCliAuthErrorCode | null {
  const frames = cliErrorFrames(text);
  if (
    frames.some((frame) =>
      /^(?:session is locked\b|session locked\b|sessionlocked\b|could not perform operation\. reason: sessionlocked\b)/.test(
        frame,
      ),
    )
  ) {
    return "AUTH_LOCKED";
  }
  if (
    frames.some(
      (frame) =>
        AUTH_EXPIRED_PHRASES.some((phrase) => frame.startsWith(phrase)) ||
        /^(?:unauthorized:\s*)?token (?:has )?expired\b/.test(frame),
    )
  ) {
    return "AUTH_EXPIRED";
  }
  if (frames.some((frame) => AUTH_REQUIRED_PHRASES.some((phrase) => frame.startsWith(phrase)))) {
    return "AUTH_REQUIRED";
  }
  return null;
}

function asAuthErrorToolResult(error: PassCliAuthError) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: error.message }],
    structuredContent: {
      error_code: error.code,
      retryable: error.retryable,
      user_action: error.userAction,
      auth_managed_by_user: true,
    },
  };
}

export function withAuthErrorHandling<TArgs extends unknown[], TResult>(
  handler: (...args: TArgs) => Promise<TResult>,
) {
  return async (...args: TArgs): Promise<TResult | ReturnType<typeof asAuthErrorToolResult>> => {
    try {
      return await handler(...args);
    } catch (error) {
      if (error instanceof PassCliAuthError) {
        return asAuthErrorToolResult(error);
      }
      throw error;
    }
  };
}
