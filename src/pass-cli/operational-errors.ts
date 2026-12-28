export const OPERATIONAL_ERROR_CODES = [
  "CLI_NOT_FOUND",
  "CLI_NOT_EXECUTABLE",
  "SESSION_STORAGE_ERROR",
  "KEY_PROVIDER_ERROR",
  "NETWORK_ERROR",
  "PERMISSION_DENIED",
  "CLI_ERROR",
] as const;

export type OperationalErrorCode = (typeof OPERATIONAL_ERROR_CODES)[number];

const FAILURE_INFO = {
  CLI_NOT_FOUND: {
    message: "The Proton Pass CLI executable was not found.",
    user_action: "Install pass-cli and ensure it is available to the MCP server.",
  },
  CLI_NOT_EXECUTABLE: {
    message: "The Proton Pass CLI executable could not be started.",
    user_action: "Check the CLI executable configuration and permissions outside MCP.",
  },
  SESSION_STORAGE_ERROR: {
    message: "Unable to access or load local Proton Pass session storage.",
    user_action:
      "Check local session storage, its permissions, and the configured key provider outside MCP.",
  },
  KEY_PROVIDER_ERROR: {
    message: "The Proton Pass key provider is unavailable or incorrectly configured.",
    user_action: "Check the configured key provider and its availability outside MCP.",
  },
  NETWORK_ERROR: {
    message: "Unable to connect to the Proton Pass service.",
    user_action: "Check network connectivity and retry.",
  },
  PERMISSION_DENIED: {
    message: "The current Proton Pass account or token lacks permission for this operation.",
    user_action: "Check the permissions granted to the current account or token outside MCP.",
  },
  CLI_ERROR: { message: "The Proton Pass CLI operation failed." },
} satisfies Record<OperationalErrorCode, { message: string; user_action?: string }>;

export class PassCliOperationalError extends Error {
  readonly name = "PassCliOperationalError";

  constructor(readonly code: OperationalErrorCode) {
    super(FAILURE_INFO[code].message);
  }
}

export function operationalErrorInfo<T extends OperationalErrorCode>(
  code: T,
): {
  code: T;
  message: string;
  user_action?: string;
} {
  return { code, ...FAILURE_INFO[code] };
}

const KEY_PROVIDER_DIAGNOSTICS = [
  "error accessing key provider",
  "error getting local key",
  "invalid proton_pass_key_provider value:",
  "proton_pass_encryption_key environment variable must be set and non-empty when using env key provider",
  "could not get local key from keyring",
  "failed to initialize macos keychain store:",
  "failed to initialize windows keyring store:",
  "failed to initialize kernel keyutils store:",
  "linux keyring: d-bus secret service is unavailable or locked.",
  "please authorize access to the system keyring",
  "error accessing credential on keyring:",
  "local key file is a symlink",
  "local key file is not a regular file",
  "error reading local key file",
  "local key file has an invalid length",
];

const STORAGE_DIAGNOSTICS = [
  "error getting base dir",
  "session directory parent is a symlink",
  "session directory is a symlink",
  "session directory path is not a directory",
  "session directory is accessible by group or others",
  "error creating session directory",
  "session file is a symlink",
  "error reading session file",
  "error opening temp session file",
  "error writing temp session file",
  "error atomically replacing session file",
  "error loading local session:",
  "error decrypting local session",
];

const NETWORK_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
]);

function classifyProcessErrorCode(code: unknown): OperationalErrorCode | null {
  if (code === "ENOENT") return "CLI_NOT_FOUND";
  if (code === "EACCES" || code === "EPERM" || code === "ENOEXEC") {
    return "CLI_NOT_EXECUTABLE";
  }
  if (typeof code === "string" && NETWORK_CODES.has(code)) return "NETWORK_ERROR";
  return null;
}

function diagnosticFrames(stderr: unknown): string[] {
  if (typeof stderr !== "string") return [];
  return stderr
    .toLowerCase()
    .split(/\r?\n/)
    .flatMap((line) => {
      const frame = line.trim().replace(/^(?:(?:error:|\d+:)\s*)+/, "");
      const nested = frame.replace(/^(?:error loading (?:local session|from storage):\s*)+/, "");
      return [frame, nested];
    });
}

function hasDiagnostic(frames: string[], phrases: string[]) {
  return frames.some((frame) => phrases.some((phrase) => frame.startsWith(phrase)));
}

export function classifyOperationalError(error: {
  code?: unknown;
  stderr?: unknown;
}): OperationalErrorCode {
  const processErrorCode = classifyProcessErrorCode(error.code);
  if (processErrorCode) return processErrorCode;

  const frames = diagnosticFrames(error.stderr);
  if (hasDiagnostic(frames, KEY_PROVIDER_DIAGNOSTICS)) return "KEY_PROVIDER_ERROR";
  if (hasDiagnostic(frames, STORAGE_DIAGNOSTICS)) return "SESSION_STORAGE_ERROR";
  if (
    frames.some((frame) =>
      /^(?:could not perform operation\. reason: (?:permissiondenied|insufficientscope|adminpermissionmissing)\b|invalid status code: 403\b|403 forbidden\b)/.test(
        frame,
      ),
    )
  ) {
    return "PERMISSION_DENIED";
  }
  // Match explicit transport diagnostics, not an authentication flow's timeout.
  if (
    frames.some((frame) =>
      /^(?:connection refused|connection reset by peer|network is unreachable|failed to lookup address information)(?:\s*\(|:|$)/.test(
        frame,
      ),
    )
  ) {
    return "NETWORK_ERROR";
  }
  return "CLI_ERROR";
}
