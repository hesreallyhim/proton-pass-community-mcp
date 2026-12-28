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

## Runtime Configuration (Developer)

Startup flags:

- `--allow-version-drift`: treat semver mismatch/version-parse uncertainty as compatible for `check_status`

Environment variables:

- `PASS_CLI_BIN`: override CLI binary path/name (default `pass-cli`) - useful for testing when you want to use a mock.
- `PASS_CLI_ALLOW_VERSION_DRIFT`: equivalent env control for `--allow-version-drift` (`true|false`, `1|0`, `yes|no`, `on|off`)
- `ALLOW_WRITE=1`: allow mutating tools, still requiring `confirm: true` per call. Attachment downloads are included because they write local files.
- `PROTON_PASS_AGENT_REASON`: optional inherited CLI reason. Prefer each tool's `agentReason` for request-specific explanations. The four tools with a required `agentReason` input do not accept this environment variable as a substitute.

Disposable test account workflow:

- Use the repo wrapper as the canonical entrypoint for project-side Proton Pass CLI calls.
- Shorthand aliases:
  - `npm run pass -- ...` (preferred npm entrypoint)
  - `scripts/pass ...` (shell wrapper)
  - `scripts/pass-dev.sh ...` (direct wrapper)
- Do not use bare `pass-cli` for normal project development/testing unless you are intentionally bypassing the repo safety conventions.
- `scripts/pass-dev.sh` defaults to `PROTON_PASS_KEY_PROVIDER=fs` and avoids keyring/keychain access unless explicitly overridden.
- Repo-local session isolation prevents accidental reuse of your default desktop/session state, but it does not by itself guarantee the correct account; use `scripts/pass-dev-preflight.sh` to assert the expected throwaway account before integration/destructive testing.
- Account preflight and authentication commands are documented in the [maintainer guide](./docs/MAINTAINERS.md#throwaway-cli-auth-quick-commands).

Precedence:

1. `--allow-version-drift` (if explicitly set)
2. `PASS_CLI_ALLOW_VERSION_DRIFT`
3. default `false`

### Demo Shell

With Docker running, use `npm run demo:shell` for an interactive shell with the repository mounted at `/workspace/project`. To run a single command, use `npm run demo:shell -- npm run check`. For recordings that need anonymized paths, run the tooling inside the container; changing the host shell prompt does not change paths emitted by host processes.

## Validation / QA

During rehabilitation, use static source inspection and fixtures only. Do not run the template drift/probe scripts or authenticated wrappers until a maintainer explicitly approves a live smoke check.

Required full check:

```bash
npm run check
```

Optional targeted checks:

```bash
npm run test
npm run typecheck
npm run lint
npm run format:check
npm run check:release:package
npm run mcp:inspect:smoke
```

`check:package:smoke` packs the build, installs it with production dependencies into a temporary consumer, and exercises MCP initialization, all 47 tool registrations, the seven template resources, read output, per-call audit reasons, and write rejection. Both smoke scripts use an isolated Node fixture and cannot select the real CLI from ambient `PASS_CLI_BIN`.

### Inspector 2

`npm run mcp:inspect` starts the Inspector web UI for the local build. Inspector 2 does not forward arbitrary shell environment variables to the server automatically. Pass each server variable explicitly, for example:

```bash
npm run mcp:inspect -- -e PASS_CLI_BIN=/absolute/path/to/approved-fixture
```

Use `npm run mcp:inspect:smoke` for the fully isolated, noninteractive fixture check. If a live session is explicitly approved, forward its CLI binary/session configuration deliberately; never rely on a shell-only fixture override. The v2 CLI uses `mcp-inspector <server command> -- <Inspector options>`; the web mode uses `--web`.

## Scope of Contributions

It is recommended to open an issue regarding any substantial change before beginning to work on a contribution. The current rehabilitation preserves the existing 47-tool surface, including gated writes. The elicitation-based authorization design in the tool schema plan remains a proposal; do not infer that it is implemented from the roadmap.

Administrative maintainer workflows (release operations, upstream watch triage, metadata upkeep) are documented in [docs/MAINTAINERS.md](./docs/MAINTAINERS.md).

## Commit and PR Policy

1. Use Conventional Commits for merge-bound work.
2. Keep PR titles in Conventional Commit format (`feat: ...`, `fix: ...`, etc.).
3. Include tests for behavior changes.
4. Keep changes focused and small where practical.

Changes that add or materially alter runtime behavior, schemas, tool contracts, CLI argument construction, or user-visible output should include automated tests. If automated tests are not practical for a change, the PR should explain why and describe the manual validation performed.

## Working Areas

- Tool registration: `src/server/register-tools.ts`
- Tool handlers: `src/tools/*`
- CLI runner and normalization: `src/pass-cli/*`
- Contract tests: `test/server/`

### Module size and complexity

`npm run check` includes a source size and complexity gate (`npm run check:complexity`), so it runs in the pre-commit hook and in CI alike. A file in `src/` fails the gate above 500 lines, and the gate fails if the average cyclomatic complexity per function exceeds 5. Files above 250 lines and an average above 3 produce warnings: those are targets, not gates. When a module grows, split it into focused schema, handler and helper files behind a barrel `index.ts`, as `src/tools/item/` and `src/tools/vault/` do.
