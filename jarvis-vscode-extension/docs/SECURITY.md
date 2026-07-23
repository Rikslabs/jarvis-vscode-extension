# Security and trust boundaries

## Supported package

The repository currently packages version `0.6.0`. Marketplace publication is not asserted by this document.

## Model endpoint boundary

JARVIS sends model-backed requests to the configured Ollama-compatible HTTP endpoint. The default is localhost. If a remote endpoint is configured, bounded repository context sent to it is subject to that endpoint operator's transport, logging, and retention policies.

`PromptSecurityService` omits sensitive path classes, bounds context, and redacts secret-like values before model-bound use. This is defense in depth and cannot guarantee detection of every proprietary secret format.

## Edit boundary

- Chat does not initiate edits automatically.
- Plans and paths are validated before proposal generation.
- Absolute paths, traversal, workspace escape, binary targets, oversized text, dirty documents, changed files, and sensitive targets are rejected.
- SafeEdit generates previews before approval.
- File deletion is rejected.
- Approved changes use VS Code `WorkspaceEdit`.
- The webview cannot apply edits directly.

## Process boundary

Verification runs only in a trusted workspace after an explicit approval boundary. Executable descriptors are selected internally and cannot be supplied by prompts or the webview.

Current descriptors cover:

- `npm run build`
- `npm test`
- local `npx tsc --noEmit`
- `python -m py_compile`

Repository build and test scripts are repository-controlled code. Review them before approval. Verification has bounded output, timeout handling, and process-tree termination. JARVIS does not install packages.

## Webview boundary

- The extension host is authoritative.
- Host-to-webview and webview-to-host messages use strict runtime validation.
- Revisions reject stale actions.
- The Content Security Policy uses nonces and media-only local resource roots.
- React renders untrusted values as text.
- Arbitrary commands, paths, settings, mission states, and executor data are not accepted from the webview.

## Persistence boundary

Mission History, Engineering Memory, and recovery checkpoints use repository-owned validators and versioned envelopes in VS Code extension storage. Records are bounded and repository-isolated where applicable.

Persistent data excludes source contents, raw prompts, model responses, terminal output, environment values, mutable executor objects, and raw exceptions. Corrupt records are ignored or isolated without overwriting valid unrelated data.

See [Recovery](RECOVERY.md) for checkpoint-specific rules.

## Recovery boundary

Recovery never resumes execution automatically. A safe, workspace-matching checkpoint requires an explicit fixed host command. Ambiguous interruption during execution cannot resume. Invalid or cross-workspace data cannot create an executable mission.

## Privacy

- No telemetry, analytics, tracking, or crash-reporting pipeline is present.
- Model traffic goes to the configured endpoint.
- Full verification output remains in the local VS Code output channel.
- Chat history remains in memory and is not restored after extension restart.
- Bounded host projections may persist through the repositories described above.

## Reporting a vulnerability

Use the repository's configured [issue tracker](https://github.com/Rikslabs/jarvis-vscode-extension/issues) only for reports that contain no credentials, private source, personal paths, or exploit secrets. If a private reporting channel is required, that maintainer contact remains a release-readiness item; do not post sensitive details publicly.
