# Security Policy

## Supported version

JARVIS v0.6.0 is the currently supported release.

## Security model

JARVIS uses a local Ollama endpoint for model requests. Repository context sent to the model remains subject to the configured local Ollama service and model.

Engineering reasoning is deterministic and read-only. The reasoner consumes bounded in-memory repository context, cannot modify files or execute processes, and provides advisory input to the existing validated planner. It cannot approve or apply its own recommendations.

Safe editing is preview-first:

- Normal chat cannot initiate file edits.
- Proposed paths must remain inside the active workspace.
- Absolute paths, traversal, symlink escapes, binary targets, and oversized files are rejected.
- Dirty documents and files changed after proposal generation block application.
- Protected or generated paths require explicit targeting.
- Potential secret-bearing files are rejected and secret-like prompt values are redacted.
- No proposal is written before explicit modal approval.
- Approved changes use VS Code `WorkspaceEdit` and participate in undo history.

Verification uses fixed internal commands only:

- `npm run build`
- `npm test`
- `npx tsc --noEmit`
- `python -m py_compile`

Ollama output and user prompts cannot create verification commands. Verification has a five-minute timeout, bounded output capture, and process-tree termination. TypeScript verification requires an existing local compiler, so JARVIS does not install packages.

## Data handling

- Conversation and mission state are stored in memory only.
- JARVIS does not implement internet access or telemetry.
- JARVIS does not read environment-variable values for prompts.
- Full verification logs remain in the local VS Code output channel.
- Persistent mission history contains only bounded summaries and metadata.
- Mission history excludes source files, selections, raw prompts, model responses, and verification logs.
- Secret-like values are redacted before mission summaries are stored.

## Reporting a vulnerability

Report vulnerabilities privately to the project maintainers. Include the affected version, reproduction steps, expected impact, and any suggested mitigation. Avoid including real credentials, private keys, or other secrets in reports.
