import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const viteUrl = 'http://127.0.0.1:5173';

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for Vite dev server at ${url}`));
          return;
        }
        setTimeout(check, 250);
      });
    };
    check();
  });
}

async function run() {
  const buildProc = spawn(
    process.execPath,
    [path.join(root, 'scripts', 'build-electron.mjs')],
    { cwd: root, stdio: 'inherit' },
  );
  await new Promise((resolve, reject) => {
    buildProc.on('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Electron build failed with code ${code}`)),
    );
  });

  const viteProc = spawn(
    process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
    ['exec', 'vite'],
    { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
  );

  await waitForServer(viteUrl);

  const electronBin = path.join(
    root,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'electron.cmd' : 'electron',
  );

  const electronProc = spawn(electronBin, ['.'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      TESSERA_DEV_SERVER_URL: viteUrl,
    },
  });

  const cleanup = () => {
    viteProc.kill();
    electronProc.kill();
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  electronProc.on('exit', (code) => {
    viteProc.kill();
    process.exit(code ?? 0);
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
