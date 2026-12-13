import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'analysis-worker': resolve('src/main/analysis/analyzeWorker.ts')
        },
        external: ['essentia.js']
      }
    }
  },
  preload: {
    build: {
      // electron-vite's preload preset forces ESM output (and .mjs names)
      // for `type: module` packages when rolldownOptions carries no output
      // format — but sandboxed preloads load through require() and cannot
      // parse ESM. Pin CJS here so sandbox:true actually works.
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          attest: resolve('src/preload/attest.ts'),
          pip: resolve('src/preload/pip.ts')
        }
      },
      // electron-vite's types predate rolldownOptions; the preset reads it
      // at runtime (and derives CJS names from its format), hence the cast.
      ...({
        rolldownOptions: {
          input: {
            index: resolve('src/preload/index.ts'),
            attest: resolve('src/preload/attest.ts'),
            pip: resolve('src/preload/pip.ts')
          },
          output: {
            format: 'cjs',
            entryFileNames: '[name].js',
            chunkFileNames: 'chunks/[name]-[hash].js'
          }
        }
      } as Record<string, unknown>)
    }
  },
  renderer: {
    // an editor's atomic write leaves a sibling .<name>.<pid>.<id>.tmpdir
    // behind for a moment; watching it locks the file on Windows and kills
    // the dev server, so the temp dirs are never watched
    server: {
      // Loopback only: the dev server must never be reachable from the LAN
      // just because someone ran `npm run dev:debug` on a shared network.
      host: '127.0.0.1',
      watch: { ignored: ['**/.*.tmpdir/**', '**/*.tmp'] }
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/renderer/index.html'),
          pip: resolve('src/renderer/pip.html'),
          attest: resolve('src/renderer/attest.html')
        }
      }
    },
    plugins: [react(), tailwindcss()]
  }
});
