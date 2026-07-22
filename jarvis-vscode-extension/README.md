# JARVIS — VS Code Extension

**NightCode Local Intelligence — Engineering Agent**

JARVIS is a local-first engineering assistant for VS Code. It connects to a configurable Ollama HTTP endpoint for chat and model-assisted planning while keeping edit approval and verification under explicit extension controls. The default and recommended local-first configuration uses `localhost`; remote endpoints are also supported when intentionally configured.

Engineering missions begin with deterministic, read-only reasoning that classifies intent, evaluates dependencies and architecture, estimates impact, complexity, and risk, and recommends a strategy before the existing mission planner runs.

## Requirements

- Access to an Ollama endpoint; the default configuration expects Ollama to be installed and running locally
- A compatible coding model installed, such as `qwen2.5-coder:7b`

## Features

- **Streaming chat** — Ask questions through the JARVIS sidebar using the configured Ollama endpoint.
- **Repository intelligence** — Inspect the active file, selection, workspace, frameworks, and bounded search results.
- **Engineering missions** — Plan changes, generate proposals, preview diffs, and wait for explicit approval.
- **Safe editing** — Validate workspace paths and file conflicts before applying a VS Code `WorkspaceEdit`.
- **Verification engine** — Run applicable whitelisted build, test, TypeScript, or Python checks after approved edits.
- **Mission memory** — Retain a configurable number of sanitized mission summaries without source files or raw prompts.

## Commands

- `JARVIS: Open`
- `JARVIS: New Mission`
- `JARVIS: Explain Current File`
- `JARVIS: Explain Selection`
- `JARVIS: Search Repository`
- `JARVIS: Plan Mission`
- `JARVIS: Preview Proposed Changes`
- `JARVIS: Apply Proposed Changes`
- `JARVIS: Cancel Mission`
- `JARVIS: Verify Workspace`
- `JARVIS: Verify Current Mission`
- `JARVIS: Show Verification Report`
- `JARVIS: Run Engineering Mission`
- `JARVIS: Show Mission History`
- `JARVIS: Clear Mission History`

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `jarvis.ollamaUrl` | `http://localhost:11434` | Ollama server URL; intentionally configured remote HTTP endpoints are supported |
| `jarvis.ollamaModel` | `qwen2.5-coder:7b` | Ollama model to use |
| `jarvis.missionHistoryLimit` | `20` | Sanitized mission summaries to retain |

## Known limitations

- File deletion and automatic directory creation are not supported.
- Verification is limited to the internal command whitelist.
- JARVIS does not install packages, commit to Git, launch applications, or retry failures autonomously.
- Chat history is not persisted across VS Code restarts.
- The configured Ollama endpoint must be reachable for model-backed features.
