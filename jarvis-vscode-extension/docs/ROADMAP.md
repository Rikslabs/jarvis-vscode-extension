# JARVIS Roadmap

## Released

### v0.1.0 — Local Intelligence

- Configurable Ollama chat with a localhost default
- Streaming responses
- VS Code sidebar integration
- Health status and basic commands

### v0.2.0 — Repository Intelligence

- Active file and selected-code context
- Workspace search
- Package-manager and framework detection
- Bounded repository context

### v0.3.0 — Mission Planning and Safe Editing

- Structured mission plans
- Complete-content edit proposals
- Read-only diff preview
- Explicit approval and `WorkspaceEdit` application
- Dirty-document and changed-file conflict detection

### v0.4.0 — Verification Engine

- Automatic post-edit verification
- Whitelisted build, test, TypeScript, and Python checks
- Five-minute timeout handling
- Concise chat reports and complete output logs

### v0.5.0 — Engineering Agent

- Central engineering workflow orchestration
- Strict mission state transitions
- Structured final mission reports
- Sanitized and bounded mission history
- Focused orchestration and memory tests

### v0.6.0 — Engineering Reasoner

- Deterministic analysis before mission planning
- Intent, dependency, architecture, impact, complexity, and risk assessment
- Structured recommendations supplied to the existing mission planner
- Read-only reasoning with no autonomous execution

## Not currently implemented

The current release does not include Git commits, autonomous repair retries, terminal-agent behavior, general-purpose internet browsing, package installation, application launching, file deletion, or rollback files. VS Code undo provides edit recovery. Model requests may use a remote Ollama endpoint when the user intentionally configures one.

No later release scope is committed in this document.
