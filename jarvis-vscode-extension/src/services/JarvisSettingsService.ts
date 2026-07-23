import type { RepositorySearchCategory } from './RepositorySearchService';

export const JARVIS_SETTINGS_MODEL_VERSION = 1;
export const MAX_VISIBLE_ACTIVITY_LIMIT = 100;
export const MAX_VISIBLE_SEARCH_LIMIT = 50;
export const MIN_VISIBLE_COLLECTION_LIMIT = 5;

export interface JarvisSettingsModel {
  readonly modelVersion: typeof JARVIS_SETTINGS_MODEL_VERSION;
  readonly reducedMotion: boolean;
  readonly compactInterface: boolean;
  readonly defaultRepositorySearchCategory: RepositorySearchCategory | 'all';
  readonly automaticRepositoryRefresh: boolean;
  readonly maximumVisibleActivityEntries: number;
  readonly maximumVisibleSearchResults: number;
}

export const JARVIS_SETTINGS_DEFAULTS: JarvisSettingsModel = Object.freeze({
  modelVersion: JARVIS_SETTINGS_MODEL_VERSION,
  reducedMotion: false,
  compactInterface: false,
  defaultRepositorySearchCategory: 'all',
  automaticRepositoryRefresh: false,
  maximumVisibleActivityEntries: MAX_VISIBLE_ACTIVITY_LIMIT,
  maximumVisibleSearchResults: MAX_VISIBLE_SEARCH_LIMIT,
});

export interface JarvisConfigurationReader {
  get<T>(key: string, fallback?: T): T | undefined;
}

export class JarvisSettingsService {
  read(configuration: JarvisConfigurationReader): JarvisSettingsModel {
    return Object.freeze({
      modelVersion: JARVIS_SETTINGS_MODEL_VERSION,
      reducedMotion: booleanSetting(configuration.get('reducedMotion'), JARVIS_SETTINGS_DEFAULTS.reducedMotion),
      compactInterface: booleanSetting(configuration.get('compactInterface'), JARVIS_SETTINGS_DEFAULTS.compactInterface),
      defaultRepositorySearchCategory: categorySetting(configuration.get('defaultRepositorySearchCategory')),
      automaticRepositoryRefresh: booleanSetting(configuration.get('automaticRepositoryRefresh'), JARVIS_SETTINGS_DEFAULTS.automaticRepositoryRefresh),
      maximumVisibleActivityEntries: integerSetting(configuration.get('maximumVisibleActivityEntries'), JARVIS_SETTINGS_DEFAULTS.maximumVisibleActivityEntries, MAX_VISIBLE_ACTIVITY_LIMIT),
      maximumVisibleSearchResults: integerSetting(configuration.get('maximumVisibleSearchResults'), JARVIS_SETTINGS_DEFAULTS.maximumVisibleSearchResults, MAX_VISIBLE_SEARCH_LIMIT),
    });
  }
}

function booleanSetting(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function integerSetting(value: unknown, fallback: number, maximum: number): number {
  return Number.isSafeInteger(value) && (value as number) >= MIN_VISIBLE_COLLECTION_LIMIT && (value as number) <= maximum ? value as number : fallback;
}

function categorySetting(value: unknown): JarvisSettingsModel['defaultRepositorySearchCategory'] {
  return ['all', 'module', 'file', 'layer', 'entry', 'test', 'review', 'memory', 'history'].includes(String(value))
    ? value as JarvisSettingsModel['defaultRepositorySearchCategory'] : JARVIS_SETTINGS_DEFAULTS.defaultRepositorySearchCategory;
}
