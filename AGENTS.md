# Agent Constraints for google-workspace-mcp-sidecar

This file defines non-negotiable constraints for any agent working on this project.
Read it before writing or reviewing any code.

## What this project is

A Node.js and TypeScript service that acts as a policy-enforcing MCP sidecar for Google Gmail and Google Calendar.

It:

- exposes a local Gmail MCP HTTP endpoint
- exposes a local Calendar MCP HTTP endpoint
- calls the Gmail API directly
- calls the Calendar API directly
- owns all OAuth credentials and tokens

It enforces:

- a fixed built-in Gmail tool set
- a fixed built-in Calendar tool set
- Gmail recipient policy for draft creation
- Gmail visibility cutoff policy for reads

Full design: [`docs/google-workspace-mcp-sidecar-plan.md`](docs/google-workspace-mcp-sidecar-plan.md)
Implementation sequence: [`docs/google-workspace-mcp-sidecar-task-list.md`](docs/google-workspace-mcp-sidecar-task-list.md)

---

## Execution rules

- Implement the task list strictly top to bottom. Do not skip ahead.
- Always work on the first unchecked task in the task list.
- Work on one task at a time.
- Each task must be complete enough to support the next before proceeding.
- Follow test-driven development: write tests first, then make them pass.
- Before marking a task done, satisfy its acceptance criteria.
- Validate with:
  - `oxfmt --check`
  - `oxlint`
  - `npm run typecheck`
  - `npm test`

---

## Architecture rules

Five layers, strict dependency direction:

```text
mcp-server → policy-and-application → google-integration → persistence
all layers → shared-types-and-config
```

### Layer responsibilities

| Layer                        | Owns                                                                             |
| ---------------------------- | -------------------------------------------------------------------------------- |
| `src/mcp/`                   | MCP HTTP handling, route dispatch, request decoding, response encoding           |
| `src/policy/`                | Gmail recipient enforcement, Gmail visibility cutoff enforcement, request gating |
| `src/google/`                | Gmail API adapter and Calendar API adapter                                       |
| `src/oauth/`                 | OAuth token storage, reload, refresh, bootstrap flow, file permissions           |
| `src/config/` + `src/types/` | Config structs, DTOs, shared error types                                         |
| `src/log/`                   | Tiny local logger wrapper around `console.*`                                     |

### Hard dependency prohibitions

- `policy/` must not import MCP transport request or response types
- `google/` must not import MCP server routing code
- `oauth/` must not import MCP server-layer code
- `types/` and `config/` must not import from higher-level layers

### Service structure rules

- use native `node:http` plus MCP SDK transports unless a concrete limitation forces a framework
- do not add a web framework by default
- use relative imports throughout `src/`; do not add TypeScript path aliases (`paths` in tsconfig) — they are not resolved by Node.js at runtime under `NodeNext` module resolution without a bundler or post-processor

### No barrel index files

Do not create `index.ts` files that only re-export from other modules. Every module must be imported by its concrete file path (e.g. `../config/config.js`, not `../config/index.js`).

Implementation files that happen to live alone in a directory must be given a descriptive name (e.g. `config.ts`, `log.ts`, `types.ts`) rather than `index.ts`.

The only `index.ts` permitted is the top-level application entrypoint `src/index.ts`.

---

## Security constraints

**Credentials must never appear in:**

- MCP responses to downstream clients
- log output
- thrown error messages when avoidable
- any HTTP response body except the OAuth success/failure callback page text

**Secret storage requirements:**

- stored only in a sidecar-owned directory
- token files and other secret-bearing files must be `0600`
- directories containing secret-bearing files must be `0700`
- not exposed through any MCP endpoint
- persisted across container restarts

If secret-bearing files or directories are more permissive than allowed, the service must fail closed rather than silently using them.

**Policy enforcement is fail-closed:**

- if config validation fails, do not start
- if recipient policy evaluation fails unexpectedly, reject the request
- if Gmail cutoff evaluation fails unexpectedly, reject or redact the request
- blocked requests must fail locally; they must never reach Google
- if authentication is required and bootstrap does not complete successfully, do not start serving MCP

---

## Tool and policy rules

**Tool surface is fixed in code:**

Gmail endpoint exposes exactly:

- `search_threads`
- `get_thread`
- `list_drafts`
- `create_draft`

Calendar endpoint exposes exactly:

- `list_calendars`
- `list_events`
- `get_event`
- `suggest_time`
- `create_event`
- `update_event`
- `respond_to_event`

Do not add config for enabling or disabling tools.

**Gmail recipient policy (`create_draft`):**

- parse `to`, `cc`, `bcc` and normalize: trim whitespace, lowercase
- if `allowed_recipients` contains `"*"`, allow all recipients
- otherwise every normalized address must appear explicitly in `allowed_recipients`
- enforce before calling Gmail

**Gmail visibility cutoff policy:**

- enforce a configured `visibility_cutoff_date`
- `search_threads` must inject a server-side cutoff into every Gmail query
- `list_drafts` must apply the same cutoff
- `get_thread` must reject or redact any thread that would expose older content
- clients must not be able to bypass the cutoff with their own query

---

## Runtime rules

- one normal service run path only
- use one HTTP listener and one exposed container port for both MCP endpoints and the OAuth callback path
- if a usable token exists, start serving normally
- if no usable token exists, print the auth URL, wait for the callback, persist the token, then continue startup
- do not try to open a browser automatically
- run as non-root by default
- allow operators to choose the runtime user at deployment time instead of baking one fixed username into the image

---

## Dependencies

- prefer the smallest dependency set that still keeps OAuth, Gmail, Calendar, and MCP integrations straightforward
- use `@modelcontextprotocol/sdk` for MCP server support — this is the stable production package; `@modelcontextprotocol/server` and `@modelcontextprotocol/node` are alpha packages and should not be used
- use `googleapis` for Gmail and Calendar API access
- do not add alternate HTTP client libraries unless a concrete need appears
- do not add a logging library initially; use the local logger wrapper around `console.*`
