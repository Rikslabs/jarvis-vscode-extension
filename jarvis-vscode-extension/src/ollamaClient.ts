import * as vscode from 'vscode';
import {
  OllamaChatRequest,
  OllamaChatResponse,
  OllamaMessage,
} from './types';

export class OllamaClient {
  private getBaseUrl(): string {
    const config = vscode.workspace.getConfiguration('jarvis');
    let url = config.get<string>('ollamaUrl', 'http://localhost:11434');
    // Remove trailing slash to avoid double slashes when appending /api/...
    if (url.endsWith('/')) {
      url = url.slice(0, -1);
    }
    return url;
  }

  private getModel(): string {
    const config = vscode.workspace.getConfiguration('jarvis');
    return config.get<string>('ollamaModel', 'qwen2.5-coder:7b');
  }

  async checkHealth(): Promise<boolean> {
    try {
      const response = await fetch(`${this.getBaseUrl()}/api/tags`, {
        signal: AbortSignal.timeout(5000),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  async chat(
    messages: OllamaMessage[],
    onToken?: (token: string) => void
  ): Promise<string> {
    const baseUrl = this.getBaseUrl();
    const model = this.getModel();
    const requestBody: OllamaChatRequest = {
      model,
      messages,
      stream: true,
      options: {
        temperature: 0.3,
        top_p: 0.9,
      },
    };

    const response = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(120000),
    });

    if (!response.ok) {
      const errorText = await response.text();
      let errorMessage: string;
      try {
        const errorJson = JSON.parse(errorText);
        errorMessage = errorJson.error || `HTTP ${response.status}`;
      } catch {
        errorMessage = `HTTP ${response.status}: ${errorText}`;
      }
      throw new Error(errorMessage);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('Response body is not readable');
    }

    const decoder = new TextDecoder();
    let fullContent = '';

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split('\n').filter((line) => line.trim());

        for (const line of lines) {
          try {
            const parsed: OllamaChatResponse = JSON.parse(line);
            if (parsed.message?.content) {
              fullContent += parsed.message.content;
              onToken?.(parsed.message.content);
            }
          } catch {
            // Skip malformed JSON lines
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    return fullContent;
  }

  async getSystemPrompt(): Promise<string> {
    const workspaceFolders = vscode.workspace.workspaceFolders;
    let workspaceContext = 'No workspace is currently open.';

    if (workspaceFolders && workspaceFolders.length > 0) {
      const workspace = workspaceFolders[0];
      workspaceContext = `The currently opened VS Code workspace is "${workspace.name}" at path "${workspace.uri.fsPath}". This is the active engineering mission.`;
    }

    const model = this.getModel();

    return `You are JARVIS, the NightCode engineering assistant. Your current local intelligence engine is Ollama model '${model}'. When asked about your model, answer exactly that you are JARVIS powered locally by '${model}'. Never claim to be GPT-4, ChatGPT, Claude, Gemini, or another model unless the configured model name actually says so. You help the user understand, design, debug, review, and improve software. Be accurate, practical, and cautious. Never claim that a file was changed unless an actual tool changed it. ${workspaceContext}`;
  }
}
