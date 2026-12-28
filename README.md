<div align="center"><img src="./assets/social-preview-image.png" width="400px"></div>

<br />

[![CI](https://github.com/hesreallyhim/proton-pass-community-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/hesreallyhim/proton-pass-community-mcp/actions/workflows/ci.yml)
[![Production Hygiene](https://github.com/hesreallyhim/proton-pass-community-mcp/actions/workflows/production-hygiene.yml/badge.svg)](https://github.com/hesreallyhim/proton-pass-community-mcp/actions/workflows/production-hygiene.yml)
![NPM Version](https://img.shields.io/npm/v/proton-pass-community-mcp?style=flat&color=forestgreen)
[![Codacy Badge](https://app.codacy.com/project/badge/Coverage/5e174e31330149d68d4bba97373ce576)](https://app.codacy.com/gh/hesreallyhim/proton-pass-community-mcp/dashboard?utm_source=gh&utm_medium=referral&utm_content=&utm_campaign=Badge_coverage)
[![Dependabot Updates](https://github.com/hesreallyhim/proton-pass-community-mcp/actions/workflows/dependabot/dependabot-updates/badge.svg)](https://github.com/hesreallyhim/proton-pass-community-mcp/actions/workflows/dependabot/dependabot-updates)
[![OpenSSF Scorecard](https://api.securityscorecards.dev/projects/github.com/hesreallyhim/proton-pass-community-mcp/badge?style=flat)](https://api.securityscorecards.dev/projects/github.com/hesreallyhim/proton-pass-community-mcp)
[![OpenSSF Best Practices](https://www.bestpractices.dev/projects/12721/badge)](https://www.bestpractices.dev/projects/12721)

`proton-pass-community-mcp` is an MCP server for Proton Pass, with broad coverage of `pass-cli` operations.

It is an independent community project. It is not affiliated with or endorsed by Proton AG.

The integration provides:

- typed tool inputs with `zod`
- stdio transport for MCP clients

### CLI compatibility baseline: 2.8.2

The server targets CLI 2.8.2. Compatibility is checked against upstream source and local fixtures; live vault integration has not been validated.

## Available Tools

The server exposes the following MCP tool surface:

| Tool                              | Purpose                                          |
| --------------------------------- | ------------------------------------------------ |
| `view_session_info`               | Session/account status from `pass-cli info`      |
| `view_user_info`                  | User account details from `pass-cli user info`   |
| `check_status`                    | Check user authentication status and CLI version |
| `inject`                          | Inject secrets into template files               |
| `run`                             | Run commands with secret references resolved     |
| `list_vaults`                     | List vaults                                      |
| `list_shares`                     | List shares                                      |
| `list_invites`                    | List pending invitations                         |
| `accept_invite`                   | Accept an invitation token                       |
| `reject_invite`                   | Reject an invitation token                       |
| `view_settings`                   | View current Proton Pass CLI settings            |
| `list_vault_members`              | List members of a specific vault                 |
| `update_vault_member`             | Update a vault member role                       |
| `remove_vault_member`             | Remove a vault member                            |
| `list_items`                      | List vault or share items, omitting contents     |
| `search_items`                    | Search items by title                            |
| `view_item`                       | View item by URI or selectors                    |
| `create_vault`                    | Create a vault                                   |
| `update_vault`                    | Update a vault name                              |
| `delete_vault`                    | Delete a vault                                   |
| `share_vault`                     | Share a vault with a user                        |
| `transfer_vault`                  | Transfer vault ownership                         |
| `create_login_item`               | Create a login item                              |
| `create_login_item_from_template` | Create a login item from template payload        |
| `create_note_item`                | Create a note item                               |
| `create_credit_card_item`         | Create a credit card item                        |
| `create_wifi_item`                | Create a WiFi item                               |
| `create_custom_item`              | Create a custom item from template payload       |
| `create_identity_item`            | Create an identity item from template payload    |
| `move_item`                       | Move an item between vaults                      |
| `trash_item`                      | Move an item to trash                            |
| `untrash_item`                    | Restore an item from trash                       |
| `update_item`                     | Update an item field set                         |
| `delete_item`                     | Delete an item                                   |
| `list_item_attachments`           | List attachment IDs, names, and sizes            |
| `upload_item_attachment`          | Upload a file from the server host to an item    |
| `download_item_attachment`        | Download an item attachment                      |
| `list_item_members`               | List members of an item                          |
| `update_item_member`              | Update an item member role                       |
| `remove_item_member`              | Remove an item member                            |
| `create_item_alias`               | Create an alias item                             |
| `share_item`                      | Share an item with a user                        |
| `generate_item_totp`              | Generate item TOTP codes                         |
| `generate_random_password`        | Generate a random password                       |
| `generate_passphrase`             | Generate a passphrase                            |
| `generate_totp`                   | Generate TOTP from secret/URI                    |
| `score_password`                  | Score password strength                          |

Coverage goal: provide comprehensive support for Proton Pass CLI workflows that fit MCP tool semantics. Intentionally excluded are CLI behaviors that are purely interactive or otherwise not a good fit for reliable MCP tool execution.

The `search_items` operation is additional functionality that is not provided by the base CLI.

Mutative tools require write gate opt-in (`ALLOW_WRITE=1`) and explicit per-call confirmation (`confirm: true`). This includes `download_item_attachment`, which can overwrite a local file, and `inject`/`run`. `delete_item` permanently deletes an item without requiring it to be trashed first.

`update_item` supports text, hidden, and TOTP types for new custom fields. Existing fields retain their types. `list_item_attachments` returns metadata without downloading file contents; `upload_item_attachment` reads a file on the server host and requires the write gate and confirmation.

**Audit reasons:** `update_item`, `trash_item`, `untrash_item`, and `update_vault` require an explicit `agentReason` for every session type. The server validates the reason before invoking the CLI. Other audited tools accept an optional `agentReason`; see [audit-reason policy](./docs/TOOL_SCHEMA_PLAN.md#cli-compatibility-policy).

## Available Resources

The server also exposes static MCP resources for item-create template snapshots:

- `pass://templates/item-create` (catalog/index)
- `pass://templates/item-create/login`
- `pass://templates/item-create/note`
- `pass://templates/item-create/credit-card`
- `pass://templates/item-create/wifi`
- `pass://templates/item-create/custom`
- `pass://templates/item-create/identity`

Snapshot artifact source:

- [docs/testing/item-create-templates.snapshot.json](./docs/testing/item-create-templates.snapshot.json)

These resources provide examples for six CLI template types. They are not authoritative validation schemas or necessarily create-ready values (WiFi needs a nonblank SSID). Login templates include `totp_uri`.

## Item Discovery Contract

`list_items` and `search_items` project CLI JSON into item references, omitting nested item contents and secrets. Unknown JSON envelopes and invalid JSON fail without returning the raw payload. The legacy `list_items.output: "human"` hint also returns JSON references and cannot bypass this projection; it does not accept pagination parameters. Explicit `view_item` field reads preserve the field's text rather than parsing JSON-looking secrets.

`list_items` and `search_items` both support MCP pagination:

- Input fields:
  - `pageSize` (optional, `1..250`, default `100` for JSON output)
  - `cursor` (optional non-negative integer string offset, for example `"100"`)
- Behavior:
  - Response includes `items`, `pageSize`, `cursor`, `returned`, `total`, and `nextCursor`.
  - Use `nextCursor` in a follow-up call to fetch the next page.

`list_items` also forwards `filterType`, `filterState`, and `sortBy` to `pass-cli item list`.

`search_items` semantics:

- title-only search (`field: "title"`)
- matching modes: `contains`, `prefix`, `exact`
- optional `caseSensitive`
- an omitted vault/share selector searches the CLI's default vault, not all vaults

## Requirements

> [!NOTE]
> Currently, the server expects the user to handle authentication. If it's not able to authenticate, it will simply prompt the user to authenticate using one of the `pass-cli` methods.

- Node.js `24.x` or `26.x`
- `pass-cli` installed and authenticated
- MCP client capable of stdio transport

## Install and Run via npm/npx

Install from npm or run directly with `npx`:

```bash
npm install --global proton-pass-community-mcp
proton-pass-community-mcp --allow-version-drift
```

or:

```bash
npx -y proton-pass-community-mcp --allow-version-drift
```

## MCP Client Configuration

Example MCP server config using `npx` package execution:

```json
{
  "mcpServers": {
    "proton-pass-community-mcp": {
      "command": "npx",
      "args": ["-y", "proton-pass-community-mcp", "--allow-version-drift"]
    }
  }
}
```

## Authentication Model

1. Authentication is user-managed outside MCP with `pass-cli login`.
2. Use the default browser login flow or a pre-provisioned personal access token (PAT).
3. On auth failure, tools return standardized `AUTH_*` errors and a retry instruction.
4. The MCP server does not collect credentials, OTP codes, private keys, or PAT values.
5. PAT-backed login does not change the boundary: login/logout remain outside MCP, and PAT provisioning is not currently exposed as an MCP tool surface.
6. Use `check_status` once as a session preflight (not per tool call); rely on `AUTH_*` fallback errors if the session later expires.
7. `check_status` compares your local CLI version against the compatibility baseline and reports a version assessment for LLMs:
   - `equal`: exact semver match
   - `compatible`: semver differs but appears compatible by policy
   - `possibly_incompatible`: semver indicates potential drift, or version parsing/execution prevented a strict comparison
8. Version assessments are advisory. `check_status` is marked as an MCP error only when connectivity/authentication fails.
9. There is no MCP-specific API token auth layer in this server. Authentication methods are those supported by `pass-cli` in the server process environment.
10. Agent provisioning and agent-token login also remain outside MCP. `agentReason` is an audit explanation, not a credential or authorization grant. It is forwarded only to that invocation as `PROTON_PASS_AGENT_REASON`; the server does not invent reasons or mutate its process environment. Non-agent sessions can omit it except on the four mutation tools listed above. Permission/capability denials remain errors rather than instructions to reauthenticate.
11. A valid reason does not make mutation and audit delivery atomic. Never automatically retry a failed mutation: inspect its state first. `check_status` uses `info` plus `--version`; it is a session preflight, not proof that every capability or remote API call will succeed.

## Startup Flags

- `--allow-version-drift`: treat semver mismatch/version-parse uncertainty as compatible for `check_status`

Equivalent environment variable:

- `PASS_CLI_ALLOW_VERSION_DRIFT=true|false` (accepted truthy values: `true`, `1`, `yes`, `on`; falsy: `false`, `0`, `no`, `off`)
- If both are set, the CLI flag takes precedence.

## Notes

- This is not an official Proton project.
- This project currently targets Proton Pass via `pass-cli` only.
- See [ROADMAP.md](./ROADMAP.md) for planned features.
- In addition to the MCP server, there is an agent [skill file](./skills/pass-cli-mcp/SKILL.md) that is intended to be integrated with this MCP - however, it is currently only a draft.
- Contributions are welcome. See [CONTRIBUTING.md](./CONTRIBUTING.md) if you're interested in contributing to this project.

LICENSE

GPL-3 &copy; 2026 Really Him
