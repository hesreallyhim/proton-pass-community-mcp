import type { PassCliRunner } from "./runner.js";
import { operationalErrorInfo, PassCliOperationalError } from "./operational-errors.js";

const PROJECT_PASS_CLI_BASELINE_VERSION = "2.8.2";

type Semver = { major: number; minor: number; patch: number; prerelease?: string };
type CompatibilityStatus = "equal" | "compatible" | "possibly_incompatible";

export type PassCliVersionPolicy = {
  allowVersionDrift?: boolean;
};

type VersionError = {
  code: "CLI_NOT_FOUND" | "CLI_NOT_EXECUTABLE" | "CLI_ERROR" | "INVALID_RESPONSE";
  message: string;
  user_action?: string;
};

export type PassCliVersionStatus = {
  baselineVersion: string;
  detectedVersion: string | null;
  compatibilityStatus: CompatibilityStatus | null;
  allowVersionDrift: boolean;
  error?: VersionError;
};

export function parseSemver(text: string): Semver | null {
  const match = text.match(
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/,
  );
  if (!match || match[0] !== text) return null;
  const [, majorText, minorText, patchText, prerelease] = match;
  const [major, minor, patch] = [majorText, minorText, patchText].map(Number);
  if (![major, minor, patch].every(Number.isSafeInteger)) return null;
  if (prerelease?.split(".").some((part) => /^0\d+$/.test(part))) return null;
  return { major, minor, patch, ...(prerelease ? { prerelease } : {}) };
}

function parseCliVersion(stdout: string) {
  const match = stdout.trim().match(/^Proton Pass CLI (\S+) \((?:[a-f0-9]{4,64}|unknown)\)$/);
  if (!match) return null;
  const semver = parseSemver(match[1]);
  return semver ? { version: match[1], semver } : null;
}

export function evaluatePassCliCompatibility(
  detected: Semver,
  pinned: Semver,
  policy: PassCliVersionPolicy = {},
): { compatibilityStatus: CompatibilityStatus; reason: string } {
  const allowVersionDrift = policy.allowVersionDrift === true;
  const driftAssessment = allowVersionDrift ? "compatible" : "possibly_incompatible";

  if (detected.prerelease) {
    return {
      compatibilityStatus: driftAssessment,
      reason: "Prerelease CLI versions require explicit version-drift opt-in.",
    };
  }

  if (detected.major !== pinned.major) {
    return {
      compatibilityStatus: driftAssessment,
      reason: allowVersionDrift
        ? `Major mismatch detected (${detected.major} vs ${pinned.major}), but version-drift override is enabled.`
        : `Major mismatch detected (${detected.major} vs ${pinned.major}); this may be incompatible.`,
    };
  }

  if (detected.minor < pinned.minor) {
    return {
      compatibilityStatus: driftAssessment,
      reason: allowVersionDrift
        ? `Detected minor version ${detected.minor} is lower than baseline ${pinned.minor}, but version-drift override is enabled.`
        : `Detected minor version ${detected.minor} is lower than baseline ${pinned.minor}; this may be incompatible.`,
    };
  }

  if (detected.minor > pinned.minor) {
    return {
      compatibilityStatus: "compatible",
      reason: `Detected minor version ${detected.minor} is newer than baseline ${pinned.minor}.`,
    };
  }

  if (detected.patch !== pinned.patch) {
    return {
      compatibilityStatus: "compatible",
      reason: `Patch differs (detected ${detected.patch}, baseline ${pinned.patch}).`,
    };
  }

  return {
    compatibilityStatus: "equal",
    reason: "Detected version exactly matches the baseline.",
  };
}

export async function checkPassCliVersion(
  passCli: PassCliRunner,
  policy: PassCliVersionPolicy = {},
): Promise<PassCliVersionStatus> {
  const common = {
    baselineVersion: PROJECT_PASS_CLI_BASELINE_VERSION,
    allowVersionDrift: policy.allowVersionDrift === true,
  };
  try {
    const { stdout } = await passCli(["--version"]);
    const detected = parseCliVersion(stdout);
    const baseline = parseSemver(common.baselineVersion);
    if (!detected || !baseline) {
      return {
        ...common,
        detectedVersion: null,
        compatibilityStatus: null,
        error: {
          code: "INVALID_RESPONSE",
          message: "The Proton Pass CLI returned an invalid version response.",
        },
      };
    }
    return {
      ...common,
      detectedVersion: detected.version,
      compatibilityStatus: evaluatePassCliCompatibility(detected.semver, baseline, policy)
        .compatibilityStatus,
    };
  } catch (error) {
    const code =
      error instanceof PassCliOperationalError &&
      (error.code === "CLI_NOT_FOUND" || error.code === "CLI_NOT_EXECUTABLE")
        ? error.code
        : "CLI_ERROR";
    return {
      ...common,
      detectedVersion: null,
      compatibilityStatus: null,
      error: operationalErrorInfo(code),
    };
  }
}
