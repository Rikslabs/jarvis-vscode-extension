# JARVIS Architecture

## Overview

JARVIS is a local-first VS Code extension that combines streaming Ollama chat, repository intelligence, preview-first editing, and post-edit verification. The extension keeps model interaction separate from repository inspection, edit safety, and command execution.

`PromptSecurityService` is the shared policy boundary for model-bound repository context and persisted mission summaries. It omits sensitive paths, redacts likely secrets, and enforces line and UTF-8 byte limits before context reaches Ollama-facing services.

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
                 - configured-endpoint health checks
                 - streaming chat requests

Engineering Mission Commands
      |
      v
EngineeringAgent
  |-- RepositoryContextService
  |     - bounded mission context
  |
  |-- EngineeringReasoner
  |     - deterministic intent and impact analysis
  |     - dependency, architecture, complexity, and risk assessment
  |     - advisory implementation recommendations
  |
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
  |-- VerificationService
        - project-aware check selection
        - Workspace Trust and execution approval gate
        - whitelisted process execution
        - timeout and output capture
        - concise and full reports
  |
  +-- MissionMemoryService
        - sanitized mission summaries
        - bounded globalState persistence
```

`MissionController` remains as a compatibility facade for commands introduced in v0.3 and v0.4. It delegates orchestration to `EngineeringAgent` and has no independent workflow state.

## Chat flow

Normal chat builds a system prompt and bounded repository context, appends conversation history, and streams the Ollama response into the existing webview. Normal chat never starts an editing mission automatically.

## Mission flow

1. The user explicitly starts or plans an engineering mission.
2. `EngineeringAgent` assigns a unique mission ID and collects repository context.
3. `EngineeringReasoner` performs deterministic, read-only intent, dependency, architecture, impact, complexity, and risk analysis.
4. `MissionPlanner` receives the reasoning as advisory context, asks Ollama for a structured plan, and validates it.
5. `SafeEditService` generates complete proposed file contents.
6. Proposed contents are exposed through an in-memory content provider and opened with `vscode.diff`.
7. A modal dialog requests explicit approval.
8. Approved changes are revalidated and submitted as a `WorkspaceEdit`.
9. Approved target documents are saved.
10. `VerificationService` runs applicable whitelisted checks.
11. `EngineeringAgent` produces the final report and stores a sanitized summary through `MissionMemoryService`.

## State model

The in-memory mission states are:

```text
idle
collecting_context
planning
planned
generating_changes
preview_ready
awaiting_approval
applying
verifying
verified
completed
verification_failed
cancelled
error
```

Source context, plans, proposals, and raw prompts are not persisted across extension reloads. Only bounded and sanitized final mission summaries are retained.

## Trust boundaries

- Ollama may propose plans and file contents but cannot approve changes or select executable verification commands.
- The reasoner operates only on collected in-memory context and cannot write files or execute commands.
- Repository paths are normalized, workspace-bound, and revalidated before preview and apply.
- Only the user can approve a `WorkspaceEdit`.
- Verification commands come from fixed internal descriptors and never from prompts.
