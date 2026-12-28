# Separate session, profile, and CLI diagnostics

## Context and Problem Statement

Session preflight currently exposes account information and overlaps with account-information tools. Callers need a minimal session check, explicit profile access, and independent CLI compatibility diagnostics with predictable responses.

## Considered Options

- Keep the combined status and session-information tools.
- Add a detailed login check alongside existing account tools.
- Separate session, profile, and CLI diagnostics.

## Decision Outcome

Chosen option: "Separate session, profile, and CLI diagnostics", because each tool has a distinct purpose and routine preflight does not require account identity.

All three tools accept only an empty object and publish validated JSON output schemas. Text content mirrors structured JSON. Errors use a sanitized `error` object with `code`, `message`, and optional `user_action`; raw CLI output is never returned. CLI invocation errors discard raw arguments, output, and causes at the runner boundary; known operational failures receive specific error codes.

- `check_session` invokes `pass-cli info --output json` and returns only `status`: `authenticated`, `unauthenticated`, `locked`, or `error`, with an error object for unsuccessful checks. Successful preflight does not guarantee every remote operation or permission. Lock configuration does not establish current lock state.
- `view_user_info` invokes `pass-cli user info --output json` and returns a `profile` object with defined fields: `email`, `plan`, `subscription_end`, `vault_limit`, `alias_limit`, `totp_limit`, `storage_used`, `storage_quota`, and `session_lock_after_seconds`. Unknown fields are stripped and invalid responses fail without raw output. On failure, `profile` is null. There is no output-format argument.
- `check_cli_version` invokes only `pass-cli --version` and returns `detected_version`, `baseline_version`, `assessment`, and `allow_version_drift`. Version mismatch is advisory; execution or parsing failure is an error regardless of the drift override. Parse only the supported stdout version line, preserve semantic-version identifiers, and assess prereleases conservatively unless drift is allowed.

Remove `check_status` and `view_session_info` in this breaking release. Recognize missing, expired, and locked sessions without treating unrelated failures as login failures. Standardize these tools on JSON; JSON is the preferred direction for future contracts, but other tools remain outside this change.

### Consequences

- Routine preflight omits account identity and version checks remain available without authentication.
- Clients must use the separate tools and the fixed profile schema.
