const path = require('node:path');
const { build } = require('esbuild');

const projectRoot = path.resolve(__dirname, '..');

build({
  absWorkingDir: projectRoot,
  entryPoints: [path.join(projectRoot, 'src', 'ui', 'missionTimelineEntry.tsx')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  outfile: path.join(projectRoot, 'media', 'missionTimeline.js'),
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
