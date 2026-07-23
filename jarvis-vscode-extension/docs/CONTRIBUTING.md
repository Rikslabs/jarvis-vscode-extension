# Contributing

## Prerequisites

- Git
- Node.js compatible with the repository's development dependencies
- npm
- Visual Studio Code 1.85.0 or later for extension-host testing
- A compatible Ollama endpoint only for manual model-backed testing

## Setup

```text
npm install
npm run compile
```

Do not commit local endpoint credentials, environment files, generated VSIX files, logs, coverage, editor state, or private repository fixtures.

## Required verification

Run the checks relevant to the change and run the complete release sequence before proposing a release:

```text
npm run lint
npm run compile
npm test
npm run package
npm run test:vsix-activation
npm run test:performance
npm run test:release-readiness
npm run test:v1-certification
```

`npm run package` must run before packaged activation and release-readiness validation so both inspect the exact current VSIX.
The certification command orchestrates the existing local release checks; it does not authorize publication.

## Contribution expectations

- Keep changes narrowly scoped and production-ready.
- Add deterministic tests for behavior and failure paths.
- Preserve existing public command identifiers, setting keys, schemas, and storage keys unless a separately reviewed migration requires a change.
- Do not add telemetry, tracking, hidden writes, or implicit execution.
- Do not include raw exceptions, prompts, source contents, environment values, secrets, or personal paths in UI projections, persistence, fixtures, or documentation.
- Use repository-owned or clearly licensed assets only.
- Update the changelog and focused documentation when externally visible behavior changes.

## Permanent engineering principles

- One authority per responsibility.
- Host-owned state and revisions.
- Presentation-only webview.
- Deterministic behavior.
- Bounded resources.
- Versioned persistence.
- Strict validation at every boundary.
- Explicit approval for edits and process execution.
- Packaged VSIX as release truth.

## Architectural constraints

Do not introduce a second mission lifecycle, execution coordinator, repository scanner, event stream, revision source, persistence layer, settings database, or command router. New UI must consume host-owned projections and remain presentation-only.

Execution changes must preserve the established chain documented in [Architecture](ARCHITECTURE.md). Security-sensitive changes must update [Security](SECURITY.md), and recovery changes must update [Recovery](RECOVERY.md).

## Pull-request review

Review for:

- Simpler equivalent implementation.
- Duplicate authority or logic.
- Unbounded state, listeners, timers, caches, or payloads.
- Stale revisions, cross-workspace state, and disposal races.
- Unsafe paths, commands, HTML, persistence, or error disclosure.
- Package contents and Marketplace metadata regressions.
- Accessibility, keyboard operation, focus restoration, reduced motion, and readable theme contrast.

The repository has no verified private vulnerability-reporting channel. Do not place sensitive vulnerability details in a public issue.
