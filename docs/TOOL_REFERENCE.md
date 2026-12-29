# Tool Reference

This document describes the implemented MCP surface. Input schemas are published through `tools/list`; the tables below summarize their selectors and results.

## General Behavior

- Item discovery returns metadata references; use `view_item` for item contents or a selected field.
- CLI invocation failures return fixed messages without command arguments, raw stdout/stderr, or local paths.
- Selected read tools return `structuredContent` alongside the same JSON serialized in `content`. Other tools return formatted JSON or plain text in `content`.
- `list_items`, `score_password`, and `generate_totp` use JSON output without an output-format selector.
- Authentication, PAT administration, CLI installation and updates, and SSH-agent lifecycle are managed outside this MCP server.

## CLI Compatibility Policy

The compatibility baseline is CLI 2.8.2, covering 50 tools and seven static resources. Local fixtures verify the wrapper contracts against reviewed upstream source; they do not establish live vault compatibility.

`agentReason` must contain non-whitespace text and at most 300 Unicode code points; its original text is preserved. It is passed in a copy of the child environment as `PROTON_PASS_AGENT_REASON`, never as a command argument, never generated automatically, and never assigned to global process state. It provides an audit explanation, not permission to access secrets or mutate data.

| Requirement                                                        | Existing tools                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Required for every session type, validated before invoking the CLI | `update_item`, `trash_item`, `untrash_item`, `update_vault`                                                                                                                                                                                                                                                |
| Optional input; agent sessions require it upstream                 | `view_item`, `generate_item_totp`, `create_login_item`, `create_login_item_from_template`, `create_note_item`, `create_credit_card_item`, `create_wifi_item`, `create_custom_item`, `create_identity_item`, `move_item`, `delete_item`, `list_item_attachments`, `upload_item_attachment`, `inject`, `run` |

The server requires these four inputs for every session type and validates them before invoking the CLI. Upstream also validates reasons before these mutations. An inherited environment reason does not replace a required tool input. Optional omissions preserve the inherited CLI environment. Audit delivery and mutation are not atomic; callers must inspect state before retrying a failed mutation.

`download_item_attachment` requires both `ALLOW_WRITE=1` and `confirm: true`, because it can overwrite local files. The same gates apply to all mutations, `inject`, and `run`. `delete_item` permanently deletes without requiring prior trash. Login, PAT/agent provisioning, and agent-token login remain out of band. Capability denials do not become re-login instructions merely because their error text says `Forbidden`.

`check_session` checks session availability using `info`, without returning account identity. Successful preflight does not guarantee every remote operation or permission. `check_cli_version` independently checks `--version` against the advisory 2.8.2 baseline.

## Shared Schemas

### `ItemRef` (canonical list/search object)

```json
{
  "id": "string",
  "share_id": "string | null",
  "vault_id": "string | null",
  "title": "string | null",
  "display_title": "string",
  "type": "string | null",
  "state": "string | null",
  "create_time": "string | null",
  "modify_time": "string | null",
  "uri": "pass://<share_id>/<id> | null"
}
```

Title fallback policy:

1. Use `content.title` when non-empty.
2. Otherwise use the current metadata payload's top-level `title` when non-empty.
3. Otherwise set `title: null` and `display_title: "[untitled:<short-id>]"`.

Item-list parsing reads snake_case identifiers and nested `share` / `vault` objects, with URI fallback. It does not infer camelCase aliases.

Notes:

1. Current top-level `item_type` takes precedence for `ItemRef.type`; snake_case and kebab-case names are normalized to filter tokens. Legacy `content.content.<Type>` (for example `Login`) remains a fallback.
2. Nested secret-bearing fields (passwords, TOTP URIs, passkeys, notes) must not be surfaced in `ItemRef`.

### `CursorPage<T>`

```json
{
  "items": "T[]",
  "cursor": "string",
  "pageSize": 100,
  "returned": 100,
  "total": 708,
  "nextCursor": "string | null"
}
```

Cursor is a non-negative integer offset string (`"0"`, `"100"`, ...). Paginated tools accept `pageSize` from 1 through 250, with a default of 100.

### `InviteRef` (canonical invitation list object)

```json
{
  "id": "string",
  "type": "string | null",
  "target_name": "string | null",
  "inviter": "string | null",
  "role": "string | null",
  "state": "string | null",
  "create_time": "string | null"
}
```

Notes:

1. In the CLI invitation list, the field named `token` serializes an invitation ID, not an authentication bearer token. It is projected to `InviteRef.id` so callers can select it for `accept_invite` or `reject_invite`; those existing tools keep the input name `inviteToken` and pass it as a positional ID after `--`.
2. Exclude bearer credentials and raw invitation internals; include only metadata needed for triage and follow-up selection.

### `VaultMemberRef` (canonical vault-member list object)

```json
{
  "id": "string",
  "username": "string | null",
  "email": "string | null",
  "role": "string | null",
  "state": "string | null",
  "create_time": "string | null"
}
```

## Item Discovery Contract

### `list_items`

Input:

1. Exactly one selector: `vaultName` or `shareId`.
2. Filters: `filterType`, `filterState`, `sortBy`.
3. Pagination: `pageSize`, `cursor`.

Output:

1. `structuredContent: CursorPage<ItemRef>`.
2. No full sensitive fields.
3. Only item references are returned; item contents require an explicit `view_item` call.
4. The CLI is always asked for JSON without `--show-secrets`. Only an array or an object with an `items` array is accepted; invalid JSON and unknown envelopes produce a generic error without the raw payload.

### `search_items` (MCP-native, not direct CLI parity)

Input:

1. `query` (required).
2. `field` (default and only supported value: `"title"`).
3. `match` enum: `contains | prefix | exact` (default `contains`).
4. `caseSensitive` boolean (default `false`).
5. `vaultName` or `shareId` optional selector. Omitting both searches the CLI's default vault, not all vaults.
6. `filterType`, `filterState`, `sortBy` passthrough.
7. `pageSize`, `cursor`.

Output:

1. `structuredContent: CursorPage<ItemRef>`.
2. `queryMeta` object with `field`, `match`, and `caseSensitive`.

Items without a title do not match a search query.

## Additional Read Contracts

### `list_invites`

Input:

1. `pageSize`, `cursor`.
2. Use `arguments: {}` when no pagination is needed.

Output:

1. `structuredContent: CursorPage<InviteRef>`.
2. Reference-only invite metadata, including the invitation ID projected from current CLI `token`; no authentication bearer credentials.
3. When structured parsing is unavailable, return best-effort normalized text in `content`.

### `list_vault_members`

Input:

1. Scope selector: exactly one of `shareId` or `vaultName`.
2. `pageSize`, `cursor`.

Output:

1. `structuredContent: CursorPage<VaultMemberRef>`.
2. `scope` object echoing the selector used (`shareId` or `vaultName`).
3. When structured parsing is unavailable, return best-effort normalized text in `content`.

### `view_settings`

Input:

1. none.

Output:

1. `structuredContent` with parsed settings when machine-readable shape is derivable.
2. `content` remains present for debugging/interoperability.

## Resources

| URI                                   | Content                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------ |
| `pass://templates/item-create`        | Catalog of the six template types                                                    |
| `pass://templates/item-create/<type>` | Template example for `login`, `note`, `credit-card`, `wifi`, `custom`, or `identity` |

All seven resources load from the packaged [template snapshot](./testing/item-create-templates.snapshot.json); reading them does not invoke the CLI. See [template contracts](#template-contracts) for validation rules.

## Tools

The inventory contains only registered tools. `?` marks an optional input; `confirm` is required at execution time for writes even though its schema allows omission. Selector alternatives such as `shareId | vaultName` are explained in the detailed contracts and published schemas.

### Session and Utilities

| Tool                | Source                             | Input Summary                                          | Output Summary                         |
| ------------------- | ---------------------------------- | ------------------------------------------------------ | -------------------------------------- |
| `check_session`     | `pass-cli info --output json`      | none                                                   | Minimal session status                 |
| `check_cli_version` | `pass-cli --version`               | none                                                   | CLI version and advisory compatibility |
| `view_user_info`    | `pass-cli user info --output json` | none                                                   | Allowlisted profile                    |
| `inject`            | `pass-cli inject`                  | `inFile`, `outFile?`, `fileMode?`, `force?`, `confirm` | Rendered text or file-write status     |
| `run`               | `pass-cli run`                     | `command[]`, `envFiles[]?`, `noMasking?`, `confirm`    | Command output                         |

### Diagnostic Responses

`check_session`, `view_user_info`, and `check_cli_version` accept only `{}`. They publish output schemas and return the same validated JSON in `structuredContent` and text content. Failures set `isError: true` and include `error: {code, message, user_action?}` without raw CLI output. Session/profile error codes distinguish `AUTH_REQUIRED`, `AUTH_EXPIRED`, `AUTH_LOCKED`, `CLI_NOT_FOUND`, `CLI_NOT_EXECUTABLE`, `SESSION_STORAGE_ERROR`, `KEY_PROVIDER_ERROR`, `NETWORK_ERROR`, `PERMISSION_DENIED`, `CLI_ERROR`, and `INVALID_RESPONSE`. Known process codes and CLI diagnostics determine the category; unrecognized failures remain `CLI_ERROR`. Recovery instructions are fixed text; only authentication failures suggest login or unlock.

- `check_session`: `{status, error?}`. Status is `authenticated`, `unauthenticated`, `locked`, or `error`. Success returns only `{"status":"authenticated"}`; all other states include an error. A configured lock does not imply the session is currently locked.
- `view_user_info`: `{profile, error?}`. The profile contains `email` and `plan` strings; nonnegative safe-integer `storage_used` and `storage_quota`; and nullable nonnegative safe integers `subscription_end`, `vault_limit`, `alias_limit`, `totp_limit`, and `session_lock_after_seconds`. Subscription end is a Unix timestamp in seconds; storage is in bytes and lock timeout in seconds. Unknown fields are omitted. On failure, `profile` is null.
- `check_cli_version`: `{detected_version, baseline_version, assessment, allow_version_drift, error?}`. Assessment is `equal`, `compatible`, or `possibly_incompatible`; mismatches are advisory. Execution or parsing failure sets detected version and assessment to null and includes an error, regardless of the drift override. This tool does not check authentication. Its error codes are limited to `CLI_NOT_FOUND`, `CLI_NOT_EXECUTABLE`, `CLI_ERROR`, and `INVALID_RESPONSE`. It parses only stdout in the single-line format `Proton Pass CLI <semver> (<hex-commit-or-unknown>)`; unrelated text and stderr cannot supply a version. Full prerelease/build identifiers are preserved. Prereleases are `possibly_incompatible` unless version drift is allowed.

### Vault Tools

| Tool                  | Source                         | Input Summary                                               | Output Summary               |
| --------------------- | ------------------------------ | ----------------------------------------------------------- | ---------------------------- |
| `list_vaults`         | `pass-cli vault list`          | `output?`                                                   | Vault list                   |
| `create_vault`        | `pass-cli vault create`        | `name`, `confirm`                                           | Created vault status         |
| `update_vault`        | `pass-cli vault update`        | `shareId \| vaultName`, `newName`, `agentReason`, `confirm` | Update status                |
| `delete_vault`        | `pass-cli vault delete`        | `shareId \| vaultName`, `confirm`                           | Delete status                |
| `share_vault`         | `pass-cli vault share`         | `shareId \| vaultName`, `email`, `role?`, `confirm`         | Share result                 |
| `transfer_vault`      | `pass-cli vault transfer`      | `shareId \| vaultName`, `memberShareId`, `confirm`          | Transfer result              |
| `list_vault_members`  | `pass-cli vault member list`   | `shareId \| vaultName`, `pageSize?`, `cursor?`              | `CursorPage<VaultMemberRef>` |
| `update_vault_member` | `pass-cli vault member update` | `shareId \| vaultName`, `memberShareId`, `role`, `confirm`  | Update status                |
| `remove_vault_member` | `pass-cli vault member remove` | `shareId \| vaultName`, `memberShareId`, `confirm`          | Remove status                |

### Item Discovery and Read

| Tool                 | Source               | Input Summary                                                                            | Output Summary              |
| -------------------- | -------------------- | ---------------------------------------------------------------------------------------- | --------------------------- |
| `list_items`         | `pass-cli item list` | `vaultName \| shareId`, `filterType?`, `filterState?`, `sortBy?`, `pageSize?`, `cursor?` | `CursorPage<ItemRef>`       |
| `search_items`       | MCP-native           | `query`, title-search params, selectors, filters, paging                                 | `CursorPage<ItemRef>`       |
| `view_item`          | `pass-cli item view` | `uri` or selector tuple, `field?`, `output?`                                             | Full item or selected field |
| `generate_item_totp` | `pass-cli item totp` | `uri` or selector tuple, `field?`, `output?`                                             | TOTP value(s)               |

### Login URLs

`list_item_urls` accepts an item-only `uri`, or exactly one of `shareId`/`vaultName` and one of `itemId`/`itemTitle`, plus optional `agentReason`. It is read-only and returns only `{urls: string[]}` in mirrored JSON text and `structuredContent`. URL values are preserved exactly, with exact duplicates removed in first-seen order. Custom fields and autofill modes are omitted. Non-login items and malformed CLI responses fail without returning raw item data.

### Item Write and Lifecycle

| Tool           | Source                  | Input Summary                                                                                                                                                        | Output Summary |
| -------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `update_item`  | `pass-cli item update`  | required: `fields[]`, `agentReason`, `confirm`; optional: `fieldType` (`text`, `hidden`, `totp`); optional scope: `shareId \| vaultName`; xor: `itemId \| itemTitle` | Update status  |
| `move_item`    | `pass-cli item move`    | required: `confirm`; source selector: `fromShareId \| fromVaultName`; destination selector: `toShareId \| toVaultName`; xor: `itemId \| itemTitle`                   | Move status    |
| `delete_item`  | `pass-cli item delete`  | required: `shareId`, `itemId`, `confirm`                                                                                                                             | Delete status  |
| `share_item`   | `pass-cli item share`   | required: `shareId`, `itemId`, `email`, `confirm`; optional: `role`                                                                                                  | Share status   |
| `trash_item`   | `pass-cli item trash`   | required: `confirm`, `agentReason`; selector: `shareId? \| vaultName?`; xor: `itemId \| itemTitle`                                                                   | Trash status   |
| `untrash_item` | `pass-cli item untrash` | required: `confirm`, `agentReason`; selector: `shareId? \| vaultName?`; xor: `itemId \| itemTitle`                                                                   | Restore status |

`update_item`, `trash_item`, and `untrash_item` use the CLI default vault when their scope selector is omitted. `update_item.fieldType` selects the type of newly created custom fields and defaults to `text`; existing fields retain their types.

`update_item.fields` contains `key=value` assignments, split at the first `=`. Common built-ins are `title` and `note`; login built-ins are `email`, `username`, `password`, and `urls`. For example, `["username=example-user", "urls=https://example.com"]` replaces the username and adds a login URL. URL values are comma-separated and additive; an empty `urls=` does not remove existing URLs. Use plural `urls`: unknown keys such as `url` create custom fields, and existing custom fields with matching names take precedence over login built-ins.

Use `list_item_urls` to verify login URL updates. It returns `{ "urls": ["https://example.com"] }`, removes exact duplicates, and omits unrelated item contents. Raw `view_item` field extraction retains CLI semantics; a custom field named `urls` remains distinct from the built-in URLs.

### Item Creation

| Tool                              | Source                                          | Input Summary                                                                                                                                                                                                       | Output Summary |
| --------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `create_login_item`               | `pass-cli item create login`                    | required: `title`, `confirm`; optional: selector (`shareId` or `vaultName`), `username`, `email`, `password`, `url`, `generatePassword`                                                                             | Created item   |
| `create_login_item_from_template` | `pass-cli item create login --from-template`    | required: `template.title`, `confirm`; optional: selector (`shareId` or `vaultName`), `template.username`, `template.email`, `template.password`, `template.totp_uri`, `template.urls[]`, `template.extra_fields[]` | Created item   |
| `create_note_item`                | `pass-cli item create note`                     | required: `title`, `confirm`; optional: selector (`shareId` or `vaultName`), `note`                                                                                                                                 | Created item   |
| `create_credit_card_item`         | `pass-cli item create credit-card`              | required: `title`, `confirm`; optional: selector (`shareId` or `vaultName`), `cardholderName`, `number`, `cvv`, `expirationDate`, `pin`, `note`                                                                     | Created item   |
| `create_wifi_item`                | `pass-cli item create wifi`                     | required: `title`, `ssid`, `confirm`; optional: selector (`shareId` or `vaultName`), `password`, `security`, `note`                                                                                                 | Created item   |
| `create_custom_item`              | `pass-cli item create custom --from-template`   | required: `template.title`, `confirm`; optional: selector (`shareId` or `vaultName`), `template.note`, `template.sections[]`, `template.extra_fields[]`                                                             | Created item   |
| `create_identity_item`            | `pass-cli item create identity --from-template` | required: `template.title`, `confirm`; optional: selector (`shareId` or `vaultName`), `template.extra_fields[]`, template identity fields                                                                           | Created item   |

#### Template Contracts

The [snapshot](./testing/item-create-templates.snapshot.json) supplies examples for six CLI template types. Template resources are examples, not validation schemas or necessarily create-ready values: WiFi requires a nonblank SSID, and the CLI does not copy the credit-card template's `card_type` into the creation payload. Live `--get-template` calls remain outside the MCP tool surface.

`create_login_item_from_template`, `create_custom_item`, and `create_identity_item` use strict schemas that reject unknown keys. Each accepts optional `extra_fields`: an array of strict objects with required `kind` and `title` strings and an optional `value` string. Kinds use canonical lowercase `text`, `hidden`, or `totp`; titles are at most 255 characters and values at most 10,000. Omitting the array or a field value preserves that omission when forwarding the template through stdin. Upstream defaults an omitted value to an empty string. These bounds and canonical spellings are MCP input policy.

Login templates accept nullable optional `username`, `email`, `password`, and `totp_uri`, plus an optional `urls` string array. Custom templates accept nullable optional `note` and optional `sections`; each section requires `section_name` and `fields`, and each field requires `field_name`, `field_type`, and `value`. Section field types are `text`, `hidden`, `totp`, or `timestamp`; timestamp values are signed 64-bit integer strings in Unix seconds. Identity templates accept the nullable optional fields defined in the [creation schemas](../src/tools/item/schemas-create.ts).

Optional `agentReason` applies to all seven creation tools. WiFi uses `--from-template -` in every scope to send its password through stdin; it accepts `unspecified` security and rejects whitespace-only SSIDs. Credit-card expiration is empty or `YYYY-MM` with year 2000–9999 and month 01–12.

### Item Alias, Attachment, and Members

| Tool                       | Source                              | Input Summary                                                                                             | Output Summary       |
| -------------------------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------- | -------------------- |
| `create_item_alias`        | `pass-cli item alias create`        | `shareId \| vaultName`, `prefix`, `output?`, `confirm`                                                    | Alias item           |
| `list_item_attachments`    | `pass-cli item attachment list`     | optional scope: `shareId \| vaultName`; required selector: `itemId \| itemTitle`; optional: `agentReason` | Attachment metadata  |
| `upload_item_attachment`   | `pass-cli item attachment upload`   | same selectors; required: `filePath`, `confirm`; optional: `name`, `concurrency`, `agentReason`           | Upload status        |
| `download_item_attachment` | `pass-cli item attachment download` | `shareId`, `itemId`, `attachmentId`, `outputPath`, `confirm`                                              | Download status/path |
| `list_item_members`        | `pass-cli item member list`         | `shareId`, `itemId`, `output?`                                                                            | Member list          |
| `update_item_member`       | `pass-cli item member update`       | `shareId`, `memberShareId`, `role`, `confirm`                                                             | Update status        |
| `remove_item_member`       | `pass-cli item member remove`       | `shareId`, `memberShareId`, `confirm`                                                                     | Remove status        |

`list_item_attachments` and `upload_item_attachment` accept at most one scope selector (`shareId` or `vaultName`), using the default vault when omitted, and require exactly one item selector (`itemId` or `itemTitle`). Both accept optional `agentReason`. Listing returns `{attachments: [{id, name, size}]}` in `structuredContent` and serialized text, without file contents.

Uploading reads `filePath` on the server host and requires `ALLOW_WRITE=1` and `confirm: true`. Optional `name` defaults to the file name; optional `concurrency` is an integer from 1 through 4,294,967,295 and defaults to 4 upstream. The result is a text status.

### Sharing, Invitations, Passwords, and Settings

| Tool                       | Source                                  | Input Summary                                     | Output Summary          |
| -------------------------- | --------------------------------------- | ------------------------------------------------- | ----------------------- |
| `list_shares`              | `pass-cli share list`                   | `onlyItems?`, `onlyVaults?`, `output?`            | Shares list             |
| `list_invites`             | `pass-cli invite list`                  | `pageSize?`, `cursor?`                            | `CursorPage<InviteRef>` |
| `accept_invite`            | `pass-cli invite accept`                | `inviteToken`, `confirm`                          | Accept status           |
| `reject_invite`            | `pass-cli invite reject`                | `inviteToken`, `confirm`                          | Reject status           |
| `generate_random_password` | `pass-cli password generate random`     | `length?`, `numbers?`, `uppercase?`, `symbols?`   | Password result         |
| `generate_passphrase`      | `pass-cli password generate passphrase` | `count?`, `separator?`, `capitalize?`, `numbers?` | Passphrase result       |
| `score_password`           | `pass-cli password score`               | `password`                                        | Strength report         |
| `generate_totp`            | `pass-cli totp generate`                | `secretOrUri`                                     | TOTP value              |
| `view_settings`            | `pass-cli settings view`                | none                                              | Settings object         |
| `set_default_vault`        | `pass-cli settings set default-vault`   | `vaultName \| shareId`, `confirm`                 | Set status              |
| `unset_default_vault`      | `pass-cli settings unset default-vault` | `confirm`                                         | Unset status            |

The CLI default-format setting is managed outside the MCP server. The runner selects JSON for commands that support machine-readable output.
