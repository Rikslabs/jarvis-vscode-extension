import * as path from 'path';
import * as vscode from 'vscode';

export interface ActiveFileContext {
  filename: string;
  absolutePath: string;
  language: string;
  contents: string;
}

export interface SelectedCodeContext {
  text: string;
  startLine: number;
  endLine: number;
}

export interface WorkspaceInfo {
  root: string | null;
  name: string | null;
  gitRoot: string | null;
  topLevelFolders: string[];
  packageManager: string | null;
  frameworks: string[];
}

export interface WorkspaceSearchResult {
  filename: string;
  path: string;
  matchingLine: number | null;
  preview: string;
}

interface TextSearchMatchLike {
  uri: vscode.Uri;
  ranges: vscode.Range | vscode.Range[];
  preview: { text: string };
}

interface WorkspaceTextSearchApi {
  findTextInFiles(
    query: { pattern: string; isCaseSensitive?: boolean },
    options: { include?: string; exclude?: string; maxResults?: number },
    callback: (result: TextSearchMatchLike) => void
  ): Thenable<unknown>;
}

const FILE_LINE_LIMIT = 500;
const SELECTION_LINE_LIMIT = 300;
const SEARCH_RESULT_LIMIT = 20;
const SEARCH_EXCLUDE = '**/{node_modules,.git,out,dist,build,.next,coverage}/**';

export class RepositoryContextService {
  getActiveFile(): ActiveFileContext | null {
    const document = vscode.window.activeTextEditor?.document;
    if (!document || document.uri.scheme !== 'file') {
      return null;
    }

    return {
      filename: path.basename(document.fileName),
      absolutePath: document.fileName,
      language: document.languageId,
      contents: document.getText(),
    };
  }

  getSelectedCode(): SelectedCodeContext | null {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      return null;
    }

    return {
      text: editor.document.getText(editor.selection),
      startLine: editor.selection.start.line + 1,
      endLine: editor.selection.end.line + 1,
    };
  }

  async getWorkspaceInfo(): Promise<WorkspaceInfo> {
    const workspaceFolder = this.getCurrentWorkspaceFolder();
    if (!workspaceFolder) {
      return {
        root: null,
        name: null,
        gitRoot: null,
        topLevelFolders: [],
        packageManager: null,
        frameworks: [],
      };
    }

    const [topLevelFolders, gitRoot, packageManager, frameworks] =
      await Promise.all([
        this.getTopLevelFolders(workspaceFolder.uri),
        this.findGitRoot(workspaceFolder.uri),
        this.detectPackageManager(workspaceFolder.uri),
        this.detectFrameworks(workspaceFolder.uri),
      ]);

    return {
      root: workspaceFolder.uri.fsPath,
      name: workspaceFolder.name,
      gitRoot,
      topLevelFolders,
      packageManager,
      frameworks,
    };
  }

  async searchWorkspace(query: string): Promise<WorkspaceSearchResult[]> {
    const normalizedQuery = query.trim();
    if (!normalizedQuery) {
      return [];
    }

    const results: WorkspaceSearchResult[] = [];
    const seen = new Set<string>();
    const filenameQuery = normalizedQuery.replace(/[\\/*?\[\]{}]/g, '');

    if (filenameQuery) {
      const files = await vscode.workspace.findFiles(
        `**/*${filenameQuery}*`,
        SEARCH_EXCLUDE,
        SEARCH_RESULT_LIMIT
      );
      for (const uri of files) {
        this.addSearchResult(results, seen, {
          filename: path.basename(uri.fsPath),
          path: uri.fsPath,
          matchingLine: null,
          preview: 'Filename match',
        });
      }
    }

    const workspaceApi = vscode.workspace as typeof vscode.workspace &
      WorkspaceTextSearchApi;
    if (typeof workspaceApi.findTextInFiles === 'function') {
      await workspaceApi.findTextInFiles(
        { pattern: normalizedQuery, isCaseSensitive: false },
        { exclude: SEARCH_EXCLUDE, maxResults: SEARCH_RESULT_LIMIT },
        (match) => {
          if (results.length >= SEARCH_RESULT_LIMIT) {
            return;
          }
          const range = Array.isArray(match.ranges)
            ? match.ranges[0]
            : match.ranges;
          this.addSearchResult(results, seen, {
            filename: path.basename(match.uri.fsPath),
            path: match.uri.fsPath,
            matchingLine: range.start.line + 1,
            preview: match.preview.text.trim(),
          });
        }
      );
    } else {
      await this.searchTextFallback(normalizedQuery, results, seen);
    }

    return results.slice(0, SEARCH_RESULT_LIMIT);
  }

  async buildRepositoryContext(
    userPrompt: string,
    providedSearchResults?: WorkspaceSearchResult[],
    providedWorkspace?: WorkspaceInfo
  ): Promise<string> {
    const [workspace, activeFile] = await Promise.all([
      providedWorkspace ?? this.getWorkspaceInfo(),
      Promise.resolve(this.getActiveFile()),
    ]);
    const selection = this.getSelectedCode();
    const searchResults =
      providedSearchResults ?? (await this.getRelevantSearchResults(userPrompt));

    const sections = [
      'Repository Context',
      '-------------------------',
      `Workspace: ${workspace.name ?? 'None'}`,
      `Workspace Root: ${workspace.root ?? 'None'}`,
      `Git Root: ${workspace.gitRoot ?? 'Not detected'}`,
      `Top-level Folders: ${workspace.topLevelFolders.join(', ') || 'None'}`,
      `Package Manager: ${workspace.packageManager ?? 'Not detected'}`,
      `Frameworks/Languages: ${workspace.frameworks.join(', ') || 'Not detected'}`,
    ];

    if (activeFile) {
      sections.push(
        '',
        `Active File: ${activeFile.filename}`,
        `Active File Path: ${activeFile.absolutePath}`,
        `Language: ${activeFile.language}`
      );
    } else {
      sections.push('', 'Active File: None');
    }

    if (selection) {
      sections.push(
        '',
        `Selected: Lines ${selection.startLine}-${selection.endLine}`,
        this.limitLines(selection.text, SELECTION_LINE_LIMIT)
      );
    }

    if (activeFile) {
      sections.push(
        '',
        'Current File:',
        this.limitLines(activeFile.contents, FILE_LINE_LIMIT)
      );
    }

    if (searchResults.length > 0) {
      sections.push('', 'Relevant Search Results:');
      for (const result of searchResults) {
        const location = result.matchingLine
          ? `${result.path}:${result.matchingLine}`
          : result.path;
        sections.push(`- ${location} — ${result.preview}`);
      }
    }

    sections.push('-------------------------');
    return sections.join('\n');
  }

  async getRelevantSearchResults(prompt: string): Promise<WorkspaceSearchResult[]> {
    return this.needsSearch(prompt)
      ? this.searchWorkspace(this.extractSearchQuery(prompt))
      : [];
  }

  private getCurrentWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
    const activeUri = vscode.window.activeTextEditor?.document.uri;
    return (
      (activeUri && vscode.workspace.getWorkspaceFolder(activeUri)) ||
      vscode.workspace.workspaceFolders?.[0]
    );
  }

  private async getTopLevelFolders(root: vscode.Uri): Promise<string[]> {
    try {
      const entries = await vscode.workspace.fs.readDirectory(root);
      return entries
        .filter(([, type]) => (type & vscode.FileType.Directory) !== 0)
        .map(([name]) => name)
        .filter((name) => name !== '.git')
        .sort();
    } catch {
      return [];
    }
  }

  private async findGitRoot(workspaceRoot: vscode.Uri): Promise<string | null> {
    const activePath = vscode.window.activeTextEditor?.document.uri.fsPath;
    let candidate = activePath ? path.dirname(activePath) : workspaceRoot.fsPath;
    while (candidate.startsWith(workspaceRoot.fsPath)) {
      if (await this.exists(vscode.Uri.file(path.join(candidate, '.git')))) {
        return candidate;
      }
      const parent = path.dirname(candidate);
      if (parent === candidate) break;
      candidate = parent;
    }
    return null;
  }

  private async detectPackageManager(root: vscode.Uri): Promise<string | null> {
    const candidates: Array<[string, string]> = [
      ['pnpm-lock.yaml', 'pnpm'],
      ['yarn.lock', 'Yarn'],
      ['bun.lockb', 'Bun'],
      ['bun.lock', 'Bun'],
      ['package-lock.json', 'npm'],
      ['poetry.lock', 'Poetry'],
      ['Pipfile.lock', 'Pipenv'],
      ['requirements.txt', 'pip'],
      ['Cargo.lock', 'Cargo'],
      ['go.mod', 'Go modules'],
    ];

    for (const [file, manager] of candidates) {
      if (
        (await this.exists(vscode.Uri.joinPath(root, file))) ||
        (await this.hasFile(`**/${file}`))
      ) {
        return manager;
      }
    }
    return null;
  }

  private async detectFrameworks(root: vscode.Uri): Promise<string[]> {
    const detected = new Set<string>();
    const packageFiles = await vscode.workspace.findFiles(
      '**/package.json',
      SEARCH_EXCLUDE,
      20
    );
    for (const packageFile of packageFiles) {
      const packageJson = await this.readText(packageFile);
      if (!packageJson) continue;
      try {
        const parsed = JSON.parse(packageJson) as Record<string, unknown>;
        const dependencies = {
          ...this.asRecord(parsed.dependencies),
          ...this.asRecord(parsed.devDependencies),
        };
        if (dependencies.react) detected.add('React');
        if (dependencies.next) detected.add('Next.js');
        if (dependencies.vue) detected.add('Vue');
        if (dependencies['@angular/core']) detected.add('Angular');
        if (dependencies.express) detected.add('Express');
        detected.add('Node');
        if (dependencies.typescript || (await this.exists(vscode.Uri.joinPath(root, 'tsconfig.json')))) {
          detected.add('TypeScript');
        } else {
          detected.add('JavaScript');
        }
      } catch {
        // Ignore malformed package metadata and continue with file-based detection.
      }
    }

    const pythonMetadataFiles = await vscode.workspace.findFiles(
      '**/{requirements.txt,pyproject.toml,Pipfile}',
      SEARCH_EXCLUDE,
      20
    );
    const pythonMetadataParts = await Promise.all(
      pythonMetadataFiles.map((uri) => this.readText(uri))
    );
    const pythonMetadata = pythonMetadataParts.filter(Boolean).join('\n');
    if (pythonMetadata || (await this.hasFile('**/*.py'))) {
      detected.add('Python');
      if (/fastapi/i.test(pythonMetadata)) detected.add('FastAPI');
    }
    if (await this.hasFile('**/*.csproj')) detected.add('C#');
    if ((await this.exists(vscode.Uri.joinPath(root, 'Cargo.toml'))) || (await this.hasFile('**/*.rs'))) detected.add('Rust');
    if ((await this.exists(vscode.Uri.joinPath(root, 'go.mod'))) || (await this.hasFile('**/*.go'))) detected.add('Go');
    if (!detected.has('TypeScript') && (await this.hasFile('**/*.{ts,tsx}'))) detected.add('TypeScript');
    if (!detected.has('JavaScript') && (await this.hasFile('**/*.{js,jsx,mjs,cjs}'))) detected.add('JavaScript');

    return [...detected];
  }

  private async hasFile(pattern: string): Promise<boolean> {
    return (await vscode.workspace.findFiles(pattern, SEARCH_EXCLUDE, 1)).length > 0;
  }

  private async readText(uri: vscode.Uri): Promise<string | null> {
    try {
      return new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    } catch {
      return null;
    }
  }

  private async exists(uri: vscode.Uri): Promise<boolean> {
    try {
      await vscode.workspace.fs.stat(uri);
      return true;
    } catch {
      return false;
    }
  }

  private asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  }

  private addSearchResult(
    results: WorkspaceSearchResult[],
    seen: Set<string>,
    result: WorkspaceSearchResult
  ): void {
    const key = `${result.path}:${result.matchingLine ?? 'file'}`;
    if (!seen.has(key) && results.length < SEARCH_RESULT_LIMIT) {
      seen.add(key);
      results.push(result);
    }
  }

  private async searchTextFallback(
    query: string,
    results: WorkspaceSearchResult[],
    seen: Set<string>
  ): Promise<void> {
    const files = await vscode.workspace.findFiles('**/*', SEARCH_EXCLUDE, 2000);
    const needle = query.toLocaleLowerCase();
    for (const uri of files) {
      if (results.length >= SEARCH_RESULT_LIMIT) break;
      try {
        const stat = await vscode.workspace.fs.stat(uri);
        if (stat.size > 1_000_000) continue;
        const lines = new TextDecoder().decode(
          await vscode.workspace.fs.readFile(uri)
        ).split(/\r?\n/);
        for (let index = 0; index < lines.length; index++) {
          if (lines[index].toLocaleLowerCase().includes(needle)) {
            this.addSearchResult(results, seen, {
              filename: path.basename(uri.fsPath),
              path: uri.fsPath,
              matchingLine: index + 1,
              preview: lines[index].trim(),
            });
            if (results.length >= SEARCH_RESULT_LIMIT) break;
          }
        }
      } catch {
        // Ignore unreadable or binary-like workspace files.
      }
    }
  }

  private needsSearch(prompt: string): boolean {
    return /\b(search|find|locate|where|references?|usages?|defined|definition)\b/i.test(prompt);
  }

  private extractSearchQuery(prompt: string): string {
    const cleaned = prompt
      .replace(/\b(search|find|locate|where|repository|workspace|codebase|for|is|are|the|please)\b/gi, ' ')
      .replace(/[?:"']/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned || prompt.trim();
  }

  private limitLines(contents: string, maximum: number): string {
    const lines = contents.split(/\r?\n/);
    if (lines.length <= maximum) {
      return contents;
    }
    return `${lines.slice(0, maximum).join('\n')}\n[Truncated after ${maximum} lines]`;
  }
}
