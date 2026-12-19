import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PROD_CSP =
  "default-src 'self' tessera-asset:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: tessera-asset:; font-src 'self' data:; connect-src 'self' tessera-asset: data: blob:; worker-src 'self' blob:;";

const DEV_CSP =
  "default-src 'self' tessera-asset:; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: tessera-asset:; font-src 'self' data:; connect-src 'self' ws://127.0.0.1:5173 http://127.0.0.1:5173 tessera-asset: data: blob:; worker-src 'self' blob:;";

function tesseraCspPlugin(): Plugin {
  return {
    name: 'tessera-csp',
    transformIndexHtml(_html, ctx) {
      return [
        {
          tag: 'meta',
          attrs: {
            'http-equiv': 'Content-Security-Policy',
            content: ctx.server ? DEV_CSP : PROD_CSP,
          },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), tesseraCspPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: true,
    target: 'es2022',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
});
