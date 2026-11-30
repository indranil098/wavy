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
      rollupOptions: {
        input: {
          index: resolve('src/preload/index.ts'),
          attest: resolve('src/preload/attest.ts')
        }
      }
    }
  },
  renderer: {
    // an editor's atomic write leaves a sibling .<name>.<pid>.<id>.tmpdir
    // behind for a moment; watching it locks the file on Windows and kills
    // the dev server, so the temp dirs are never watched
    server: {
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
