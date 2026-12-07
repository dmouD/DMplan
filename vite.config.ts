import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const require = createRequire(import.meta.url);

/**
 * Bundles PDF.js predefined Adobe CJK CMaps (`cmaps/*.bcmap`) and standard PostScript fonts
 * (`standard_fonts/*`) 100% offline into `dist/pdfjs/` (and serves them in dev mode) without
 * committing 185 binary files into Git. Fixes garbled/missing glyphs in Chinese & Japanese PDFs.
 */
function pdfjsOfflineAssetsPlugin(): Plugin {
  const pdfjsPkgPath = require.resolve('pdfjs-dist/package.json');
  const pdfjsRoot = path.dirname(pdfjsPkgPath);
  const srcCmaps = path.join(pdfjsRoot, 'cmaps');
  const srcFonts = path.join(pdfjsRoot, 'standard_fonts');

  return {
    name: 'dmplan-pdfjs-offline-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = (req.url || '').split('?')[0];
        let baseDir: string | null = null;
        let relName = '';
        if (rawUrl.startsWith('/pdfjs/cmaps/')) {
          baseDir = srcCmaps;
          relName = path.basename(rawUrl);
        } else if (rawUrl.startsWith('/pdfjs/standard_fonts/')) {
          baseDir = srcFonts;
          relName = path.basename(rawUrl);
        }
        if (!baseDir || !relName) {
          next();
          return;
        }
        const filePath = path.join(baseDir, relName);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          next();
          return;
        }
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        fs.createReadStream(filePath).pipe(res);
      });
    },
    closeBundle() {
      const outPdfjsDir = path.resolve(__dirname, 'dist', 'pdfjs');
      if (fs.existsSync(srcCmaps)) {
        fs.cpSync(srcCmaps, path.join(outPdfjsDir, 'cmaps'), { recursive: true });
      }
      if (fs.existsSync(srcFonts)) {
        fs.cpSync(srcFonts, path.join(outPdfjsDir, 'standard_fonts'), {
          recursive: true,
        });
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), pdfjsOfflineAssetsPlugin()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5178,
  },
  preview: {
    host: '127.0.0.1',
    port: 4178,
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 4096,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
  },
});
