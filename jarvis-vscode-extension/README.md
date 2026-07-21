# JARVIS — VS Code Extension

**NightCode Local Intelligence — Developer Preview**

JARVIS is a local-first coding assistant for VS Code. It runs entirely on your machine using Ollama, with no cloud dependencies.

## Requirements

- [Ollama](https://ollama.com) installed and running
- A compatible coding model installed (e.g., `qwen2.5-coder:7b`)

## Features

- **Activity Bar Icon** — Click the JARVIS icon in the Activity Bar to open the sidebar
- **Local AI Chat** — Ask questions about your code; responses stream in real-time
- **Workspace Awareness** — JARVIS knows which workspace is open
- **New Mission** — Clear the conversation and start fresh

## Commands

- `JARVIS: Open` — Open the JARVIS sidebar
- `JARVIS: New Mission` — Start a new conversation

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `jarvis.ollamaUrl` | `http://localhost:11434` | Ollama server URL |
| `jarvis.ollamaModel` | `qwen2.5-coder:7b` | Ollama model to use |

## Known Limitations

- Conversation-only: no file editing or terminal execution
- No persistent chat history across VS Code restarts
- Requires Ollama to be running locally