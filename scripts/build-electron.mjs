import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const watch = process.argv.includes('--watch');

/** @type {import('esbuild').BuildOptions} */
const sharedOptions = {
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  sourcemap: true,
  external: ['electron', 'node:sqlite'],
  logLevel: 'info',
};

const mainOptions = {
  ...sharedOptions,
  entryPoints: [path.join(root, 'electron', 'main.ts')],
  outfile: path.join(root, 'dist-electron', 'main.cjs'),
};

const preloadOptions = {
  ...sharedOptions,
  entryPoints: [path.join(root, 'electron', 'preload.ts')],
  outfile: path.join(root, 'dist-electron', 'preload.cjs'),
};

async function run() {
  if (watch) {
    const mainCtx = await esbuild.context(mainOptions);
    const preloadCtx = await esbuild.context(preloadOptions);
    await Promise.all([mainCtx.watch(), preloadCtx.watch()]);
    console.log('[tessera] Watching Electron main & preload bundles...');
  } else {
    await Promise.all([esbuild.build(mainOptions), esbuild.build(preloadOptions)]);
    console.log('[tessera] Built Electron main & preload bundles.');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
