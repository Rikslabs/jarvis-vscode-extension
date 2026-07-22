import * as vscode from 'vscode';
import {
  OllamaChatRequest,
  OllamaChatResponse,
  OllamaMessage,
} from './types';
import { getAuthoritativeWorkspaceFolder } from './services/RepositoryContextService';

export class OllamaNdjsonParser {
  private readonly decoder = new TextDecoder();
  private buffer = '';

  push(bytes: Uint8Array): OllamaChatResponse[] {
    this.buffer += this.decoder.decode(bytes, { stream: true });
    return this.drain(false);
  }

  finish(): OllamaChatResponse[] {
    this.buffer += this.decoder.decode();
    return this.drain(true);
  }

  private drain(includeFinalRecord: boolean): OllamaChatResponse[] {
    const records: OllamaChatResponse[] = [];
    let newline = this.buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, '');
      this.buffer = this.buffer.slice(newline + 1);
      this.parseLine(line, records);
      newline = this.buffer.indexOf('\n');
    }
    if (includeFinalRecord && this.buffer.trim()) {
      const line = this.buffer.replace(/\r$/, '');
      this.buffer = '';
      this.parseLine(line, records);
    }
    return records;
  }

  private parseLine(line: string, records: OllamaChatResponse[]): void {
    if (!line.trim()) return;
    try {
      const parsed = JSON.parse(line) as Partial<OllamaChatResponse> | null;
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.message ||
        typeof parsed.message.content !== 'string' ||
        typeof parsed.done !== 'boolean'
      ) {
        throw new Error('Invalid Ollama streaming record shape.');
      }
      records.push(parsed as OllamaChatResponse);
    } catch {
      throw new Error('Ollama returned a malformed completed streaming record.');
    }
  }
}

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
    onToken?: (token: string) => void,
    signal?: AbortSignal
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

    const requestController = new AbortController();
    const timeout = setTimeout(() => requestController.abort(), 120000);
    const abortRequest = (): void => requestController.abort(signal?.reason);
    signal?.addEventListener('abort', abortRequest, { once: true });

    try {
      if (signal?.aborted) abortRequest();
      const response = await fetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(requestBody),
        signal: requestController.signal,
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

      const parser = new OllamaNdjsonParser();
      let fullContent = '';
      const consume = (records: OllamaChatResponse[]): void => {
        for (const record of records) {
          const token = record.message?.content;
          if (!token) continue;
          fullContent += token;
          onToken?.(token);
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value?.length) consume(parser.push(value));
        }
        consume(parser.finish());
      } finally {
        reader.releaseLock();
      }

      return fullContent;
    } finally {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', abortRequest);
    }
  }

  async getSystemPrompt(): Promise<string> {
    const workspace = getAuthoritativeWorkspaceFolder();
    let workspaceContext = 'No workspace is currently open.';

    if (workspace) {
      workspaceContext = `The currently opened VS Code workspace is "${workspace.name}" at path "${workspace.uri.fsPath}". This is the active engineering mission.`;
    }

    const model = this.getModel();

    return `You are JARVIS, the NightCode engineering assistant. Your current local intelligence engine is Ollama model '${model}'. When asked about your model, answer exactly that you are JARVIS powered locally by '${model}'. Never claim to be GPT-4, ChatGPT, Claude, Gemini, or another model unless the configured model name actually says so. You help the user understand, design, debug, review, and improve software. Be accurate, practical, and cautious. Never claim that a file was changed unless an actual tool changed it. ${workspaceContext}`;
  }
}
