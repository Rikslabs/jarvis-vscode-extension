const path = require('node:path');
const { withActivatedVsix } = require('./vsix-activation-harness.cjs');

withActivatedVsix().then(({ afterDispose, vsixPath }) => {
  if (afterDispose.activeDisposables !== 0 || afterDispose.activeListeners !== 0) throw new Error(`Packaged activation leaked resources: ${JSON.stringify(afterDispose)}`);
  process.stdout.write(`Packaged extension entry loaded successfully from ${path.basename(vsixPath)}.\n`);
}).catch((error) => { console.error(error); process.exitCode = 1; });
