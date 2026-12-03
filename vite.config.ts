import { existsSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, 'dist');

/** Vite always names the page after its input (index.html); AGY loads dist/app.html. */
function renameToAppHtml(): Plugin {
  return {
    name: 'agy-notes-app-html',
    apply: 'build',
    closeBundle() {
      const from = path.join(outDir, 'index.html');
      const to = path.join(outDir, 'app.html');
      if (!existsSync(from)) return;
      if (existsSync(to)) rmSync(to);
      renameSync(from, to);
    },
  };
}

export default defineConfig({
  root: path.join(here, 'src/ui'),
  base: './',
  plugins: [react(), viteSingleFile({ removeViteModuleLoader: true }), renameToAppHtml()],
  build: {
    outDir,
    // dist/ also holds mcp-server.mjs — never wipe it.
    emptyOutDir: false,
    target: 'es2020',
    cssCodeSplit: false,
    assetsInlineLimit: 100_000_000,
    chunkSizeWarningLimit: 4096,
    reportCompressedSize: false,
  },
});
