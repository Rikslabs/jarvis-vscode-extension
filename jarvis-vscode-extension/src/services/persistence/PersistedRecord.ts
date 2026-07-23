export interface PersistedRecord<T> {
  readonly schema: string;
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly payload: T;
}

export interface PersistedRecordSchema<T> {
  readonly schema: string;
  readonly version: number;
  isPayload(value: unknown): value is T;
}

export function readPersistedRecord<T>(
  value: unknown,
  definition: PersistedRecordSchema<T>,
  now: number
): PersistedRecord<T> | undefined {
  if (isRecord(value) && 'schema' in value) {
    if (!hasOnlyKeys(value, ['schema', 'version', 'createdAt', 'updatedAt', 'payload']) ||
      value.schema !== definition.schema || value.version !== definition.version ||
      !validTimestamp(value.createdAt) || !validTimestamp(value.updatedAt) || value.updatedAt < value.createdAt ||
      !definition.isPayload(value.payload)) return undefined;
    return Object.freeze({
      schema: definition.schema,
      version: definition.version,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
      payload: value.payload,
    });
  }
  if (!definition.isPayload(value)) return undefined;
  const timestamp = normalizeTimestamp(now);
  return Object.freeze({ schema: definition.schema, version: definition.version, createdAt: timestamp, updatedAt: timestamp, payload: value });
}

export function createPersistedRecord<T>(
  payload: T,
  definition: PersistedRecordSchema<T>,
  now: number,
  previous?: PersistedRecord<T>
): PersistedRecord<T> {
  const timestamp = normalizeTimestamp(now);
  const createdAt = previous?.createdAt ?? timestamp;
  return Object.freeze({
    schema: definition.schema,
    version: definition.version,
    createdAt,
    updatedAt: Math.max(createdAt, timestamp),
    payload,
  });
}

function validTimestamp(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function normalizeTimestamp(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).length === allowed.length && Object.keys(value).every((key) => allowed.includes(key));
}
