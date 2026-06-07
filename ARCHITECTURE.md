# Architecture

`google-workspace-mcp-sidecar` is a Node.js and TypeScript service that acts as:

1. a local Gmail MCP server
2. a local Calendar MCP server
3. a direct Gmail API client
4. a direct Calendar API client

The local endpoints stay separate:

- Gmail tools are exposed only through the Gmail MCP endpoint
- Calendar tools are exposed only through the Calendar MCP endpoint

The service does not relay Google-hosted MCP servers. It owns its own MCP tool surface and translates those tools into direct Google API calls.

## Protocol choice

The sidecar uses the MCP TypeScript SDK for local MCP server support:

- `@modelcontextprotocol/server`
- `@modelcontextprotocol/node`

The HTTP transport should start with native `node:http` plus the SDK’s streamable HTTP server transport. A higher-level framework is not part of the baseline design.

## OAuth flow choice

The sidecar uses one shared Google OAuth flow for both Gmail and Calendar.

- one Google OAuth client configuration is reused for both services
- one persisted token set is stored in the sidecar-owned state directory
- the granted scope bundle covers both Gmail and Calendar API access

The service owns the bootstrap flow itself:

- if a usable token exists, startup proceeds normally
- if no usable token exists, the service prints a Google auth URL
- the same HTTP listener accepts the OAuth callback
- once authentication completes, the token is persisted and startup continues

## HTTP listener model

The service uses one HTTP listener and one configurable port for:

- Gmail MCP endpoint
- Calendar MCP endpoint
- OAuth callback route

Route separation is by path, not by port.

## Tool surface

The tool surface is fixed in code.

### Gmail MCP endpoint

Exposes exactly:

- `search_threads`
- `get_thread`
- `list_drafts`
- `create_draft`

### Calendar MCP endpoint

Exposes exactly:

- `list_calendars`
- `list_events`
- `get_event`
- `suggest_time`
- `create_event`
- `update_event`
- `respond_to_event`

There is no config-driven tool allowlist. The sidecar owns the published tool set.

## Policy model

### Gmail recipient policy

Before `create_draft` is sent to Gmail:

- parse `to`, `cc`, and `bcc`
- trim whitespace
- lowercase addresses
- allow all only if `allowed_recipients` contains `"*"`
- otherwise require every recipient to appear explicitly in `allowed_recipients`

### Gmail visibility cutoff

The sidecar enforces a configured `visibility_cutoff_date` so clients cannot see Gmail messages or drafts older than the cutoff.

- `search_threads` injects a server-side Gmail query cutoff
- `list_drafts` applies the same cutoff
- `get_thread` rejects or redacts threads that would expose older content

This is enforced server-side and cannot be bypassed by client-provided queries.

## Layers

The service is organized into five layers:

| Layer                         | Module                      | Responsibility                                                               |
| ----------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| MCP server layer              | `src/mcp/`                  | MCP HTTP handling, route dispatch, request decoding, response encoding       |
| Policy and application layer  | `src/policy/`               | Gmail recipient policy, Gmail cutoff policy, request gating                  |
| Google integration layer      | `src/google/`               | Gmail API adapter and Calendar API adapter                                   |
| Persistence layer             | `src/oauth/`                | OAuth token storage, reload, refresh, bootstrap flow, filesystem permissions |
| Shared types and config layer | `src/config/`, `src/types/` | Config structs, DTOs, shared errors                                          |
| Logging helper                | `src/log/`                  | Tiny local wrapper around `console.*`                                        |

## Allowed dependency direction

- `mcp -> policy`
- `policy -> google`
- `policy -> oauth` only through narrow interfaces when required
- `google -> oauth` for authenticated Google API access
- all layers may depend on `config`, `types`, and `log`

## Disallowed dependency direction

- `policy` must not depend on MCP transport request or response types
- `google` must not depend on MCP server routing code
- `oauth` must not depend on MCP server-layer code
- `types` and `config` must not depend on higher-level layers

## Runtime state

The runtime state should hold:

- parsed config
- Gmail API adapter
- Calendar API adapter
- OAuth/token manager
- policy state

The design should keep shared state simple and explicit. There is no requirement to emulate Rust-style ownership patterns here; instead, the focus is small modules, narrow interfaces, and minimal dependencies.

## Filesystem and secret handling

- token files and other secret-bearing files must be `0600`
- directories containing them must be `0700`
- the service must fail closed if existing permissions are too broad
- secrets, raw tokens, and auth headers must never appear in logs or MCP responses

## Development workflow

Implementation order is controlled by the task list in [`docs/google-workspace-mcp-sidecar-task-list.md`](docs/google-workspace-mcp-sidecar-task-list.md).

Agents must:

- always work on the first unchecked task
- work on one task at a time
- satisfy a task’s acceptance criteria before marking it complete
