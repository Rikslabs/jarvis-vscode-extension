# JARVIS Architecture

## Overview

JARVIS is a local-first VS Code extension that combines streaming Ollama chat, repository intelligence, preview-first editing, and post-edit verification. The extension keeps model interaction separate from repository inspection, edit safety, and command execution.

## Runtime components

```text
VS Code Commands and Chat Webview
                 |
                 v
        JarvisChatProvider
          |             |
          |             +-- RepositoryContextService
          |                    - active file and selection
          |                    - workspace and framework detection
          |                    - filename and text search
          |
          +-- OllamaClient
                 - local health checks
                 - streaming chat requests

Mission Commands
      |
      v
MissionController
  |-- MissionPlanner
  |     - structured JSON edit plans
  |     - plan and path validation
  |
  |-- SafeEditService
  |     - complete-content proposals
  |     - dirty and changed-file checks
  |     - in-memory diff previews
  |     - approved WorkspaceEdit application
  |
  +-- VerificationService
        - project-aware check selection
        - whitelisted process execution
        - timeout and output capture
        - concise and full reports
```

## Chat flow

Normal chat builds a system prompt and bounded repository context, appends conversation history, and streams the Ollama response into the existing webview. Normal chat never starts an editing mission automatically.

## Mission flow

1. The user explicitly requests mission planning.
2. `MissionPlanner` asks Ollama for a structured plan and validates it.
3. `SafeEditService` generates complete proposed file contents.
4. Proposed contents are exposed through an in-memory content provider and opened with `vscode.diff`.
5. A modal dialog requests explicit approval.
6. Approved changes are revalidated and submitted as a `WorkspaceEdit`.
7. Approved target documents are saved.
8. `VerificationService` runs applicable whitelisted checks and produces the mission report.

## State model

The in-memory mission states are:

```text
idle
planning
planned
generating_changes
preview_ready
awaiting_approval
applying
completed
verifying
verified
verification_failed
cancelled
error
```

Mission and proposal data are not persisted across extension reloads.

## Trust boundaries

- Ollama may propose plans and file contents but cannot approve changes or select executable verification commands.
- Repository paths are normalized, workspace-bound, and revalidated before preview and apply.
- Only the user can approve a `WorkspaceEdit`.
- Verification commands come from fixed internal descriptors and never from prompts.

