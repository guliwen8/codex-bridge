# Changelog

This project uses a rolling changelog. Entries are grouped by release version.

## Unreleased

- (nothing yet)

## 0.1.68

### Desktop

- Dashboard shows update source host and persistent update status.
- Added configuration change preview, confirmation prompts, and rollback hints.
- Added configuration snapshots (export), snapshot list, and selective restore.
- Added snapshot detail & diff preview (desktop).
- Onboarding wizard can jump to the relevant page.
- Added release notes + user docs entry points.
- Added secrets storage diagnostics and one-click migration when encrypted storage is available.
- Added provider capability hints for custom models and a provider capability matrix.
- Added Claude routing diagnostics and configurable Claude file proxy mode.

### Router

- Maintains the Codex `Responses`-compatible local endpoint.
- Bridges `Responses` requests to `Chat Completions` providers when needed.
- Improves error reporting for upstream failures and subscription-scope errors.
