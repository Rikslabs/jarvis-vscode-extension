export interface PromptSecurityLimits {
  maxLines: number;
  maxBytes: number;
}

export interface PromptSecurityResult<T> {
  value: T;
  warnings: string[];
  redacted: boolean;
  removed: boolean;
}

export interface ModelActiveFile {
  filename: string;
  absolutePath: string;
  language: string;
  contents: string;
}

export interface ModelSelectedText {
  text: string;
  startLine: number;
  endLine: number;
}

export interface ModelSearchResult {
  filename: string;
  path: string;
  matchingLine: number | null;
  preview: string;
}

export interface ModelReasoningContext {
  repositoryContext: string;
  activeFile: ModelActiveFile | null;
  selectedText: ModelSelectedText | null;
  relevantSearchResults: ModelSearchResult[];
}

const DEFAULT_LIMITS: PromptSecurityLimits = {
  maxLines: 500,
  maxBytes: 200_000,
};

const SENSITIVE_BASENAMES = new Set([
  '.env',
  'credentials',
  'credentials.json',
  'secrets.json',
  'secret.json',
  'service-account.json',
  'serviceaccount.json',
  'application_default_credentials.json',
  'azureauth.json',
  'kubeconfig',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
  'known_hosts',
  '.npmrc',
  '.yarnrc',
  '.yarnrc.yml',
  '.yarnrc.yaml',
  '.pypirc',
  '.netrc',
  'dockerconfigjson',
  '.dockerconfigjson',
  '.dockercfg',
  'registry-auth.json',
  'registry-credentials.json',
  'oci-auth.json',
]);

const SENSITIVE_EXTENSIONS = new Set([
  '.pem', '.key', '.p12', '.pfx', '.jks', '.keystore', '.cer', '.crt',
]);

const SENSITIVE_PATH_SEGMENTS = new Set([
  '.ssh', '.aws', '.azure', '.gcp', '.docker', '.containers', 'credentials', 'secrets',
]);

export class PromptSecurityService {
  isSensitivePath(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, '/').toLowerCase();
    const segments = normalized.split('/').filter(Boolean);
    const basename = segments.at(-1) ?? '';
    if (basename === '.env' || basename.startsWith('.env.')) return true;
    if (SENSITIVE_BASENAMES.has(basename)) return true;
    if (SENSITIVE_EXTENSIONS.has(this.extensionOf(basename))) return true;
    if (segments.some((segment) => SENSITIVE_PATH_SEGMENTS.has(segment))) return true;
    if (normalized === 'containers/auth.json' || normalized.endsWith('/containers/auth.json')) return true;
    if (basename.startsWith('docker-credential-')) return true;
    if (/^registry-(?:auth|credentials?)(?:\..+)?$/i.test(basename)) return true;
    return /(?:^|[._-])(secret|secrets|credential|credentials|private[-_]?key|access[-_]?token)(?:[._-]|$)/i.test(basename);
  }

  containsSensitiveData(text: string): boolean {
    return this.redactSecrets(text).redacted;
  }

  sanitizeText(
    text: string,
    limits: Partial<PromptSecurityLimits> = {}
  ): PromptSecurityResult<string> {
    const effective = { ...DEFAULT_LIMITS, ...limits };
    const warnings: string[] = [];
    const redacted = this.redactSecrets(text);
    if (redacted.redacted) warnings.push('Potential secrets were redacted from model context.');
    const lineLimited = this.limitLines(redacted.value, effective.maxLines);
    if (lineLimited.truncated) warnings.push(`Model context was limited to ${effective.maxLines} lines.`);
    const byteLimited = this.limitBytes(lineLimited.value, effective.maxBytes);
    if (byteLimited.truncated) warnings.push(`Model context was limited to ${effective.maxBytes} UTF-8 bytes.`);
    return {
      value: byteLimited.value,
      warnings,
      redacted: redacted.redacted,
      removed: false,
    };
  }

  sanitizeActiveFile(
    file: ModelActiveFile | null,
    limits: Partial<PromptSecurityLimits> = {}
  ): PromptSecurityResult<ModelActiveFile | null> {
    if (!file) return this.unchanged(null);
    if (this.isSensitivePath(file.absolutePath || file.filename)) {
      return {
        value: null,
        warnings: ['Active-file contents were omitted because the path is sensitive.'],
        redacted: false,
        removed: true,
      };
    }
    const sanitized = this.sanitizeText(file.contents, limits);
    return { ...sanitized, value: { ...file, contents: sanitized.value } };
  }

  sanitizeSelectedText(
    selection: ModelSelectedText | null,
    sourcePath?: string,
    limits: Partial<PromptSecurityLimits> = {}
  ): PromptSecurityResult<ModelSelectedText | null> {
    if (!selection) return this.unchanged(null);
    if (sourcePath && this.isSensitivePath(sourcePath)) {
      return {
        value: null,
        warnings: ['Selected text was omitted because it came from a sensitive path.'],
        redacted: false,
        removed: true,
      };
    }
    const sanitized = this.sanitizeText(selection.text, limits);
    return { ...sanitized, value: { ...selection, text: sanitized.value } };
  }

  sanitizeSearchResults(
    results: ModelSearchResult[],
    limits: Partial<PromptSecurityLimits> = {}
  ): PromptSecurityResult<ModelSearchResult[]> {
    const value: ModelSearchResult[] = [];
    const warnings: string[] = [];
    let redacted = false;
    let removed = false;
    for (const result of results) {
      if (this.isSensitivePath(result.path || result.filename)) {
        removed = true;
        continue;
      }
      const sanitized = this.sanitizeText(result.preview, {
        maxLines: limits.maxLines ?? 3,
        maxBytes: limits.maxBytes ?? 2_000,
      });
      value.push({ ...result, preview: sanitized.value });
      warnings.push(...sanitized.warnings);
      redacted ||= sanitized.redacted;
    }
    if (removed) warnings.push('Search results from sensitive paths were omitted.');
    return {
      value,
      warnings: this.unique(warnings),
      redacted,
      removed,
    };
  }

  sanitizeRepositoryContext(text: string): PromptSecurityResult<string> {
    return this.sanitizeText(text, { maxLines: 1_000, maxBytes: 300_000 });
  }

  sanitizeMissionPlanningContext(text: string): PromptSecurityResult<string> {
    return this.sanitizeText(text, { maxLines: 5_000, maxBytes: 1_500_000 });
  }

  sanitizePersistedSummary(text: string, maxBytes = 2_000): PromptSecurityResult<string> {
    return this.sanitizeText(text, { maxLines: 20, maxBytes });
  }

  sanitizeReasoningContext<T extends ModelReasoningContext>(
    context: T
  ): PromptSecurityResult<T> {
    const active = this.sanitizeActiveFile(context.activeFile, { maxLines: 500, maxBytes: 200_000 });
    const selection = this.sanitizeSelectedText(
      context.selectedText,
      context.activeFile?.absolutePath,
      { maxLines: 300, maxBytes: 100_000 }
    );
    const search = this.sanitizeSearchResults(context.relevantSearchResults);
    const repository = this.sanitizeRepositoryContext(context.repositoryContext);
    return {
      value: {
        ...context,
        repositoryContext: repository.value,
        activeFile: active.value,
        selectedText: selection.value,
        relevantSearchResults: search.value,
      },
      warnings: this.unique([
        ...active.warnings,
        ...selection.warnings,
        ...search.warnings,
        ...repository.warnings,
      ]),
      redacted: active.redacted || selection.redacted || search.redacted || repository.redacted,
      removed: active.removed || selection.removed || search.removed || repository.removed,
    };
  }

  private redactSecrets(text: string): { value: string; redacted: boolean } {
    let value = text;
    const replace = (pattern: RegExp, replacement: string): void => {
      const next = value.replace(pattern, replacement);
      if (next !== value) value = next;
    };
    replace(
      /-----BEGIN [^-\r\n]+ PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]+ PRIVATE KEY-----|$)/gi,
      '[REDACTED PRIVATE KEY]'
    );
    replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]');
    replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED JWT]');
    replace(
      /\b((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp(?:s)?|sqlserver):\/\/)([^\s/@:]+):([^\s/@]+)@/gi,
      '$1[REDACTED]:[REDACTED]@'
    );
    replace(
      /(["']?(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|connection[_-]?string)["']?\s*[=:]\s*)(["'`])[^"'`\r\n]+\2/gi,
      '$1[REDACTED]'
    );
    replace(
      /(?<![A-Za-z0-9])(["']?(?:auth|identitytoken|identity[_-]?token|registry[_-]?(?:auth|credentials?|password|secret|token)|npmAuth(?:Ident|Token)|credsstore|\.?dockerconfigjson|dockercfg)["']?\s*[=:]\s*)(["'`])[^"'`\r\n]+\2/gi,
      '$1[REDACTED]'
    );
    replace(
      /(["']?npmAlwaysAuth["']?\s*[=:]\s*)(["'`])(?!true\2|false\2|null\2)[^"'`\r\n]+\2/gi,
      '$1[REDACTED]'
    );
    replace(
      /(["']?credhelpers["']?\s*:\s*)\{[^{}]*\}/gi,
      '$1{[REDACTED]}'
    );
    replace(
      /^((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|connection[_-]?string)\s*[=:]\s*)[^\s,;#]{8,}\s*$/gim,
      '$1[REDACTED]'
    );
    replace(
      /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|connection[_-]?string)\s*[=:]\s*)[A-Za-z0-9_./+=-]{8,}(?=\s|[,;#]|$)/gi,
      '$1[REDACTED]'
    );
    replace(
      /(?<![A-Za-z0-9])((?:auth|identitytoken|identity[_-]?token|registry[_-]?(?:auth|credentials?|password|secret|token)|npmAuth(?:Ident|Token)|credsstore|\.?dockerconfigjson|dockercfg)\s*[=:]\s*)[^\s,;#]{4,}(?=\s|[,;#]|$)/gi,
      '$1[REDACTED]'
    );
    replace(
      /(npmAlwaysAuth\s*[=:]\s*)(?!true\b|false\b|null\b)[^\s,;#]{4,}(?=\s|[,;#]|$)/gi,
      '$1[REDACTED]'
    );
    replace(
      /^((?:[A-Z][A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|TOKEN|API_KEY|ACCESS_KEY|PRIVATE_KEY|CONNECTION_STRING)[A-Z0-9_]*)\s*=).*$/gim,
      '$1[REDACTED]'
    );
    replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED AWS ACCESS KEY]');
    replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|sk-(?:live-|test-)?[A-Za-z0-9_-]{16,})\b/g, '[REDACTED API KEY]');
    return { value, redacted: value !== text };
  }

  private limitLines(value: string, maximum: number): { value: string; truncated: boolean } {
    const lines = value.split(/\r?\n/);
    if (lines.length <= maximum) return { value, truncated: false };
    return { value: `${lines.slice(0, maximum).join('\n')}\n[TRUNCATED]`, truncated: true };
  }

  private limitBytes(value: string, maximum: number): { value: string; truncated: boolean } {
    const bytes = Buffer.from(value, 'utf8');
    if (bytes.length <= maximum) return { value, truncated: false };
    const fullSuffix = '\n[TRUNCATED]';
    const suffix = maximum >= Buffer.byteLength(fullSuffix) ? fullSuffix : '';
    const available = Math.max(0, maximum - Buffer.byteLength(suffix));
    let end = available;
    let prefix = '';
    while (end >= 0) {
      try {
        prefix = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, end));
        break;
      } catch {
        end--;
      }
    }
    return { value: `${prefix}${suffix}`, truncated: true };
  }

  private extensionOf(basename: string): string {
    const index = basename.lastIndexOf('.');
    return index >= 0 ? basename.slice(index) : '';
  }

  private unchanged<T>(value: T): PromptSecurityResult<T> {
    return { value, warnings: [], redacted: false, removed: false };
  }

  private unique(values: string[]): string[] {
    return [...new Set(values)];
  }
}
