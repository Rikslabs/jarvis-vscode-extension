import * as path from 'path';
import * as vscode from 'vscode';
import { PromptSecurityService } from '../security/PromptSecurityService';
import type { SanitizedRepositoryPlanningContext } from '../planner/repository/RepositoryPlanningContext';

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

export interface ModelRepositoryContext {
  repositoryContext: string;
  activeFile: ActiveFileContext | null;
  selectedText: SelectedCodeContext | null;
  relevantSearchResults: WorkspaceSearchResult[];
  warnings: string[];
}

interface TextSearchMatchLike {
  uri: vscode.Uri;
  ranges: vscode.Range | vscode.Range[];
  preview: { text: string };
}

interface WorkspaceTextSearchApi {
  findTextInFiles(
    query: { pattern: string; isCaseSensitive?: boolean },
    options: { include?: vscode.GlobPattern; exclude?: vscode.GlobPattern; maxResults?: number },
    callback: (result: TextSearchMatchLike) => void
  ): Thenable<unknown>;
}

const FILE_LINE_LIMIT = 500;
const SELECTION_LINE_LIMIT = 300;
const SEARCH_RESULT_LIMIT = 20;
const SEARCH_EXCLUDE = '**/{node_modules,.git,out,dist,build,.next,coverage}/**';

export function getAuthoritativeWorkspaceFolder(): vscode.WorkspaceFolder | undefined {
  const activeUri = vscode.window.activeTextEditor?.document.uri;
  return (
    (activeUri && vscode.workspace.getWorkspaceFolder(activeUri)) ||
    vscode.workspace.workspaceFolders?.[0]
  );
}

export class RepositoryContextService {
  constructor(private readonly promptSecurity = new PromptSecurityService()) {}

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
    const workspaceFolder = getAuthoritativeWorkspaceFolder();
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

  async getPlanningContext(): Promise<SanitizedRepositoryPlanningContext> {
    const folder = getAuthoritativeWorkspaceFolder();
    if (!folder) return { sanitized: true };
    const workspace = await this.getWorkspaceInfo();
    const uris = await vscode.workspace.findFiles(
      this.pattern(folder.uri, '**/*'), this.pattern(folder.uri, SEARCH_EXCLUDE), 80
    );
    const relevantFiles = uris.map((uri) => {
      const relativePath = path.relative(folder.uri.fsPath, uri.fsPath).replace(/\\/g, '/');
      const first = relativePath.split('/')[0];
      return {
        path: relativePath,
        module: first && first !== relativePath ? first : undefined,
        layer: inferProjectLayer(relativePath),
        language: languageFromPath(relativePath),
        summary: explainRepositoryPath(relativePath),
      };
    });
    const languages = [...new Set(relevantFiles.map((file) => file.language).filter((value): value is string => Boolean(value)))];
    const testFrameworks = inferTestFrameworks(relevantFiles.map((file) => file.path));
    const buildTools = inferBuildTools(relevantFiles.map((file) => file.path), workspace.packageManager);
    return {
      sanitized: true,
      workspaceIdentity: { id: folder.uri.toString(), name: folder.name, root: folder.uri.fsPath },
      repositoryName: folder.name,
      languages,
      frameworks: workspace.frameworks.filter((item) => !languages.includes(item)),
      relevantFiles,
      architectureHints: [...new Set(relevantFiles.map((file) => file.layer).filter((value): value is string => Boolean(value)))],
      testFrameworks,
      buildTools,
      contextTruncated: uris.length >= 80,
    };
  }

  async searchWorkspace(query: string): Promise<WorkspaceSearchResult[]> {
    const normalizedQuery = query.trim();
    const workspaceFolder = getAuthoritativeWorkspaceFolder();
    if (!normalizedQuery || !workspaceFolder) {
      return [];
    }

    const results: WorkspaceSearchResult[] = [];
    const seen = new Set<string>();
    const filenameQuery = normalizedQuery.replace(/[\\/*?\[\]{}]/g, '');

    if (filenameQuery) {
      const files = await vscode.workspace.findFiles(
        this.pattern(workspaceFolder.uri, `**/*${filenameQuery}*`),
        this.pattern(workspaceFolder.uri, SEARCH_EXCLUDE),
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
        {
          include: this.pattern(workspaceFolder.uri, '**/*'),
          exclude: this.pattern(workspaceFolder.uri, SEARCH_EXCLUDE),
          maxResults: SEARCH_RESULT_LIMIT,
        },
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
      await this.searchTextFallback(workspaceFolder.uri, normalizedQuery, results, seen);
    }

    return results.slice(0, SEARCH_RESULT_LIMIT);
  }

  async buildRepositoryContext(
    userPrompt: string,
    providedSearchResults?: WorkspaceSearchResult[],
    providedWorkspace?: WorkspaceInfo
  ): Promise<string> {
    return (await this.getModelContext(
      userPrompt,
      providedSearchResults,
      providedWorkspace
    )).repositoryContext;
  }

  async getModelContext(
    userPrompt: string,
    providedSearchResults?: WorkspaceSearchResult[],
    providedWorkspace?: WorkspaceInfo
  ): Promise<ModelRepositoryContext> {
    const [workspace, activeFile] = await Promise.all([
      providedWorkspace ?? this.getWorkspaceInfo(),
      Promise.resolve(this.getActiveFile()),
    ]);
    const selection = this.getSelectedCode();
    const searchResults =
      providedSearchResults ?? (await this.getRelevantSearchResults(userPrompt));
    const safeActive = this.promptSecurity.sanitizeActiveFile(activeFile, {
      maxLines: FILE_LINE_LIMIT,
      maxBytes: 200_000,
    });
    const safeSelection = this.promptSecurity.sanitizeSelectedText(
      selection,
      activeFile?.absolutePath,
      { maxLines: SELECTION_LINE_LIMIT, maxBytes: 100_000 }
    );
    const safeSearch = this.promptSecurity.sanitizeSearchResults(
      searchResults.slice(0, SEARCH_RESULT_LIMIT)
    );
    const warnings = [...new Set([
      ...safeActive.warnings,
      ...safeSelection.warnings,
      ...safeSearch.warnings,
    ])];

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

    if (safeActive.value) {
      sections.push(
        '',
        `Active File: ${safeActive.value.filename}`,
        `Active File Path: ${safeActive.value.absolutePath}`,
        `Language: ${safeActive.value.language}`
      );
    } else if (activeFile) {
      sections.push('', `Active File: ${activeFile.filename}`, 'Current File: [OMITTED BY CONTEXT SECURITY]');
    } else {
      sections.push('', 'Active File: None');
    }

    if (safeSelection.value) {
      sections.push(
        '',
        `Selected: Lines ${safeSelection.value.startLine}-${safeSelection.value.endLine}`,
        safeSelection.value.text
      );
    }

    if (safeActive.value) {
      sections.push(
        '',
        'Current File:',
        safeActive.value.contents
      );
    }

    if (safeSearch.value.length > 0) {
      sections.push('', 'Relevant Search Results:');
      for (const result of safeSearch.value) {
        const location = result.matchingLine
          ? `${result.path}:${result.matchingLine}`
          : result.path;
        sections.push(`- ${location} — ${result.preview}`);
      }
    }

    if (warnings.length > 0) {
      sections.push('', 'Context Security Warnings:', ...warnings.map((warning) => `- ${warning}`));
    }

    sections.push('-------------------------');
    const repositoryContext = this.promptSecurity.sanitizeRepositoryContext(
      sections.join('\n')
    );
    return {
      repositoryContext: repositoryContext.value,
      activeFile: safeActive.value as ActiveFileContext | null,
      selectedText: safeSelection.value as SelectedCodeContext | null,
      relevantSearchResults: safeSearch.value as WorkspaceSearchResult[],
      warnings: [...new Set([...warnings, ...repositoryContext.warnings])],
    };
  }

  async getRelevantSearchResults(prompt: string): Promise<WorkspaceSearchResult[]> {
    return this.needsSearch(prompt)
      ? this.searchWorkspace(this.extractSearchQuery(prompt))
      : [];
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
        (await this.hasFile(root, `**/${file}`))
      ) {
        return manager;
      }
    }
    return null;
  }

  private async detectFrameworks(root: vscode.Uri): Promise<string[]> {
    const detected = new Set<string>();
    const packageFiles = await vscode.workspace.findFiles(
      this.pattern(root, '**/package.json'),
      this.pattern(root, SEARCH_EXCLUDE),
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
      this.pattern(root, '**/{requirements.txt,pyproject.toml,Pipfile}'),
      this.pattern(root, SEARCH_EXCLUDE),
      20
    );
    const pythonMetadataParts = await Promise.all(
      pythonMetadataFiles.map((uri) => this.readText(uri))
    );
    const pythonMetadata = pythonMetadataParts.filter(Boolean).join('\n');
    if (pythonMetadata || (await this.hasFile(root, '**/*.py'))) {
      detected.add('Python');
      if (/fastapi/i.test(pythonMetadata)) detected.add('FastAPI');
    }
    if (await this.hasFile(root, '**/*.csproj')) detected.add('C#');
    if ((await this.exists(vscode.Uri.joinPath(root, 'Cargo.toml'))) || (await this.hasFile(root, '**/*.rs'))) detected.add('Rust');
    if ((await this.exists(vscode.Uri.joinPath(root, 'go.mod'))) || (await this.hasFile(root, '**/*.go'))) detected.add('Go');
    if (!detected.has('TypeScript') && (await this.hasFile(root, '**/*.{ts,tsx}'))) detected.add('TypeScript');
    if (!detected.has('JavaScript') && (await this.hasFile(root, '**/*.{js,jsx,mjs,cjs}'))) detected.add('JavaScript');

    return [...detected];
  }

  private async hasFile(root: vscode.Uri, pattern: string): Promise<boolean> {
    return (
      await vscode.workspace.findFiles(
        this.pattern(root, pattern),
        this.pattern(root, SEARCH_EXCLUDE),
        1
      )
    ).length > 0;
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
    root: vscode.Uri,
    query: string,
    results: WorkspaceSearchResult[],
    seen: Set<string>
  ): Promise<void> {
    const files = await vscode.workspace.findFiles(
      this.pattern(root, '**/*'),
      this.pattern(root, SEARCH_EXCLUDE),
      2000
    );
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

  private pattern(root: vscode.Uri, pattern: string): vscode.RelativePattern {
    return new vscode.RelativePattern(root.fsPath, pattern);
  }

}

function languageFromPath(file: string): string | undefined {
  const extension = path.extname(file).toLowerCase();
  return ({ '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript', '.py': 'Python', '.cs': 'C#', '.rs': 'Rust', '.go': 'Go', '.java': 'Java', '.kt': 'Kotlin', '.swift': 'Swift' } as Record<string, string>)[extension];
}

function inferProjectLayer(file: string): string | undefined {
  const normalized = `/${file.toLowerCase()}/`;
  if (/\/(ui|components?|views?|webview|frontend)\//.test(normalized)) return 'frontend';
  if (/\/(api|server|services?|backend|controllers?)\//.test(normalized)) return 'backend';
  if (/\/(tests?|__tests__|spec)\//.test(normalized) || /\.(test|spec)\./.test(normalized)) return 'testing';
  if (/\/(infra|deploy|scripts?|config)\//.test(normalized)) return 'infrastructure';
  return undefined;
}

function explainRepositoryPath(file: string): string {
  if (/(^|\/)(index|main|app|server|extension)\.[^.\/]+$/i.test(file)) return 'Repository entry point.';
  if (/(^|\/)(__tests__|tests?|spec)(\/|\.)|\.(test|spec)\.[^.\/]+$/i.test(file)) return 'Repository test file.';
  return 'Repository file confirmed by the existing context service.';
}

function inferTestFrameworks(files: readonly string[]): string[] {
  const joined = files.join('\n').toLowerCase();
  return [['jest', /jest\.config/], ['Vitest', /vitest\.config/], ['pytest', /pytest\.ini|conftest\.py/], ['Mocha', /mocha/]]
    .filter(([, pattern]) => (pattern as RegExp).test(joined)).map(([name]) => name as string);
}

function inferBuildTools(files: readonly string[], packageManager: string | null): string[] {
  const joined = files.join('\n').toLowerCase();
  return [...new Set([packageManager, /tsconfig\.json/.test(joined) ? 'TypeScript' : null, /webpack/.test(joined) ? 'Webpack' : null, /vite\.config/.test(joined) ? 'Vite' : null].filter((value): value is string => Boolean(value)))];
}
