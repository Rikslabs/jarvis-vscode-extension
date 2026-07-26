const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const EXTV_DEV_DIR = 'ext-dev';
const root = path.join(process.env.APPDATA, 'Code', 'User', 'workspaceStorage');

/**
 * Clear stale editor-state records from the Extension Development Host's
 * workspace storage.  This prevents the Dev Host from restoring a literal
 * editor tab whose URI was tied to a now-outdated workspace identity.
 *
 * Safety properties:
 *  - Only touches the ext-dev (Dev Host) storage, never a real workspace.
 *  - Creates a timestamped backup of both state files before modifying.
 *  - Idempotent: running multiple times is harmless.
 *  - Preserves all other key-value records (caches, settings, etc.).
 */

function backup(dbDir, dbName) {
  const src = path.join(dbDir, dbName);
  if (!fs.existsSync(src)) return undefined;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dst = path.join(dbDir, `${dbName}.jarvis-${stamp}.bak`);
  fs.copyFileSync(src, dst);
  return dst;
}

function clearMementoKeys(database, keys) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const remove = database.prepare('DELETE FROM ItemTable WHERE key = ?');
    for (const key of keys) {
      remove.run(key);
    }
    database.exec('COMMIT');
  } catch (err) {
    database.exec('ROLLBACK');
    throw err;
  }
}

function main() {
  const extDevDir = path.join(root, EXTV_DEV_DIR);
  if (!fs.existsSync(extDevDir)) {
    console.log('No ext-dev directory found; nothing to clear.');
    return;
  }

  const targets = [
    'state.vscdb',
    'state.vscdb.backup',
  ];

  const mementoKeys = [
    'memento/workbench.parts.editor',
    'memento/workbench.editors.textResourceEditor',
    'codelens/cache2',
  ];

  for (const dbName of targets) {
    const dbPath = path.join(extDevDir, dbName);
    if (!fs.existsSync(dbPath)) {
      console.log(`Skipping missing: ${dbName}`);
      continue;
    }

    // Create backup before modifying
    const bak = backup(extDevDir, dbName);
    if (bak) {
      console.log(`Backup created: ${path.basename(bak)}`);
    }

    // Clear only the memento/editor-state keys
    const database = new DatabaseSync(dbPath);
    try {
      clearMementoKeys(database, mementoKeys);
      console.log(`Cleared editor-state keys from ${dbName}`);
    } finally {
      database.close();
    }
  }

  console.log('Done.  ext-dev editor state has been sanitized.');
}

main();