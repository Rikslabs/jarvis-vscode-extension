# Security Policy

## Supported version

JARVIS v0.6.0 is the currently supported release.

## Security model

JARVIS sends model requests to the configured Ollama endpoint. The default endpoint is local, but users can configure another endpoint; repository context is therefore subject to the security and retention policy of that endpoint.

Engineering reasoning is deterministic and read-only. The reasoner consumes bounded in-memory repository context, cannot modify files or execute processes, and provides advisory input to the existing validated planner. It cannot approve or apply its own recommendations.

All model-bound repository context passes through a centralized prompt-security policy. Sensitive paths such as environment files, private keys, credential stores, token files, and certificates are omitted. Active-file content, selections, search previews, planning context, reasoning context, and persisted summaries are bounded and secret-like values are redacted. This filtering is defense in depth and cannot guarantee detection of every proprietary credential format.

Safe editing is preview-first:

- Normal chat cannot initiate file edits.
- Proposed paths must remain inside the active workspace.
- Absolute paths, traversal, symlink escapes, binary targets, and oversized files are rejected.
- Dirty documents and files changed after proposal generation block application.
- Protected or generated paths require explicit targeting.
- Potential secret-bearing files are rejected and secret-like prompt values are redacted.
- No proposal is written before explicit modal approval.
- Approved changes use VS Code `WorkspaceEdit` and participate in undo history.

Verification is disabled while VS Code marks the workspace as untrusted. In a trusted workspace, JARVIS explains the execution boundary and requests modal approval before the first verification process. Approval covers one run, or can be remembered in memory for the current workspace until the extension host restarts.

Verification uses fixed top-level command descriptors only:

- `npm run build`
- `npm test`
- `npx tsc --noEmit`
- `python -m py_compile`

`npm test` and `npm run build` execute scripts defined by the repository, and local compiler binaries are also repository-controlled code. Users should approve verification only for workspaces they trust. Ollama output and user prompts cannot create verification commands. Verification has a five-minute timeout, bounded output capture, and process-tree termination. TypeScript verification requires an existing local compiler, so JARVIS does not install packages.

## Data handling

- Conversation and mission state are stored in memory only.
- JARVIS does not provide general-purpose internet browsing or telemetry. Model requests are sent over the network when the user intentionally configures a remote Ollama endpoint.
- JARVIS does not intentionally read process environment-variable values for prompts, and sensitive model context is omitted or redacted before transmission.
- Full verification logs remain in the local VS Code output channel.
- Persistent mission history contains only bounded summaries and metadata.
- Mission history excludes source files, selections, raw prompts, model responses, and verification logs.
- Secret-like values are redacted before mission summaries are stored.

## Reporting a vulnerability

Report vulnerabilities privately to the project maintainers. Include the affected version, reproduction steps, expected impact, and any suggested mitigation. Avoid including real credentials, private keys, or other secrets in reports.
