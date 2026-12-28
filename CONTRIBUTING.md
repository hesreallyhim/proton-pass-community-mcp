# Contributing

Thanks for contributing to `proton-pass-community-mcp`.

## Development Setup

Development requires Node.js 24.22.1 or later within 24.x, or 26.12.1 or later within 26.x.

1. Install and select the default development version from `.nvmrc`:

```bash
nvm install
nvm use
```

2. Install dependencies:

```bash
npm ci
```

3. Run full local checks before opening a PR:

```bash
npm run check
npm run check:package:smoke
npm run mcp:inspect:smoke
```

CI runs these checks on Node.js 24 and 26.

### Running a Local Build

Use `npm run dev` to run from source, or `npm run build` to compile the server. To connect an MCP client to the compiled build:

```json
{
  "mcpServers": {
    "proton-pass-community-mcp": {
      "command": "node",
      "args": ["/absolute/path/to/proton-pass-community-mcp/dist/index.js", "--allow-version-drift"]
    }
  }
}
```

## CLI Configuration

Startup flags and version-override settings are documented in the [README](./README.md#startup-flags). For development:

- `PASS_CLI_BIN`: override CLI binary path/name (default `pass-cli`) - useful for testing when you want to use a mock.
- `ALLOW_WRITE=1`: allow mutating tools, still requiring `confirm: true` per call. Attachment downloads are included because they write local files.
- `PROTON_PASS_AGENT_REASON`: optional inherited CLI reason. Prefer each tool's `agentReason` for request-specific explanations. The four tools with a required `agentReason` input do not accept this environment variable as a substitute.

### Demo Shell

With Docker running, use `npm run demo:shell` for an interactive shell with the repository mounted at `/workspace/project`. To run a single command, use `npm run demo:shell -- npm run check`.

## Validation / QA

Local and CI checks use static source inspection and fixtures. A maintainer must explicitly approve live integration testing before authenticated wrappers or template drift/probe scripts are run.

Optional targeted checks:

```bash
npm run test
npm run typecheck
npm run lint
npm run format:check
npm run check:release:package
npm run mcp:inspect:smoke
```

`check:package:smoke` packs the build, installs it with production dependencies into a temporary consumer, and verifies MCP initialization and the complete tool and resource inventory, and exercises selected reads, per-call audit reasons, and write rejection. Both smoke scripts use an isolated Node fixture and cannot select the real CLI from ambient `PASS_CLI_BIN`.

### Inspector 2

`npm run mcp:inspect` starts the Inspector web UI for the local build. Inspector 2 does not forward arbitrary shell environment variables to the server automatically. Pass each server variable explicitly, for example:

```bash
npm run mcp:inspect -- -e PASS_CLI_BIN=/absolute/path/to/approved-fixture
```

Use `npm run mcp:inspect:smoke` for the fully isolated, noninteractive fixture check. If a live session is explicitly approved, forward its CLI binary/session configuration deliberately; never rely on a shell-only fixture override. The v2 CLI uses `mcp-inspector <server command> -- <Inspector options>`; the web mode uses `--web`.

### Live Integration Testing

Use an approved disposable account for live checks. Invoke the CLI through `npm run pass -- <args>` or `scripts/pass-dev.sh <args>`. The wrapper defaults to a repository-local session directory and the `fs` key provider, and rejects keyring access unless explicitly enabled. Session isolation does not verify the active account; run the account preflight before integration or destructive testing.

Browser login and preflight:

```bash
scripts/pass-dev.sh login
export PASS_DEV_EXPECTED_ACCOUNT='<throwaway-account-identifier>'
scripts/pass-dev-preflight.sh
```

For approved CI sessions, set `PASS_DEV_EXPECTED_ACCOUNT` to the approved account identifier and inject `PROTON_PASS_PAT` and `PROTON_PASS_ENCRYPTION_KEY` from the CI secret store. Use the `env` key provider:

```bash
export PROTON_PASS_KEY_PROVIDER=env
scripts/pass-dev.sh login --pat "$PROTON_PASS_PAT"
scripts/pass-dev-preflight.sh "$PASS_DEV_EXPECTED_ACCOUNT"
```

Inspect the isolated session with `scripts/pass-dev.sh info`, and end it with `scripts/pass-dev.sh logout`.

## Commit and PR Policy

For substantial changes, consider opening an issue first. Current tool contracts are documented in the [tool reference](./docs/TOOL_REFERENCE.md); release operations and upstream maintenance are in the [maintainer guide](./docs/MAINTAINERS.md).

1. Use Conventional Commits for merge-bound work.
2. Keep PR titles in Conventional Commit format (`feat: ...`, `fix: ...`, etc.).
3. Include tests for behavior changes.
4. Keep changes focused and small where practical.

Changes that add or materially alter runtime behavior, schemas, tool contracts, CLI argument construction, or user-visible output should include automated tests. If automated tests are not practical for a change, the PR should explain why and describe the manual validation performed.

## Working Areas

Use `snake_case` tool names in natural-language order, for example `list_vaults`.

- Tool registration: `src/server/register-tools.ts`
- Tool handlers: `src/tools/*`
- CLI runner and normalization: `src/pass-cli/*`
- Contract tests: `test/server/`

### Module size and complexity

`npm run check` includes a source size and complexity gate (`npm run check:complexity`), so it runs in the pre-commit hook and in CI alike. A file in `src/` fails the gate above 500 lines, and the gate fails if the average cyclomatic complexity per function exceeds 5. Files above 250 lines and an average above 3 produce warnings: those are targets, not gates. When a module grows, split it into focused schema, handler and helper files behind a barrel `index.ts`, as `src/tools/item/` and `src/tools/vault/` do.
