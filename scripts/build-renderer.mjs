// Builds the Electron renderer bundles (main app + Today widget) into dist-renderer/
// as CSP-safe IIFE scripts that load cleanly over file:// in sandboxed windows.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outDir = path.join(root, 'dist-renderer');

const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const onlyTarget = onlyArg ? onlyArg.slice('--only='.length) : null;

const TARGETS = [
  {
    key: 'app',
    entry: path.join(root, 'src', 'app', 'main.tsx'),
    html: path.join(root, 'src', 'index.html'),
    globalName: 'StudyTrackerApp',
    fileName: 'app',
  },
  {
    key: 'widget',
    entry: path.join(root, 'src', 'widget', 'main.tsx'),
    html: path.join(root, 'src', 'widget.html'),
    globalName: 'StudyTrackerWidget',
    fileName: 'widget',
  },
];

async function buildTarget(target) {
  await build({
    configFile: false,
    root,
    base: './',
    plugins: [react()],
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      cssCodeSplit: false,
      lib: {
        entry: target.entry,
        name: target.globalName,
        formats: ['iife'],
        fileName: () => `${target.fileName}.js`,
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
          assetFileNames: (assetInfo) => {
            if (assetInfo.name && assetInfo.name.endsWith('.css')) {
              return `${target.fileName}.css`;
            }
            return 'assets/[name]-[hash][extname]';
          },
        },
      },
    },
    logLevel: 'warn',
  });

  // Ensure an empty CSS file exists even if a bundle imports no CSS,
  // so <link rel="stylesheet" href="..."> never 404s.
  const cssPath = path.join(outDir, `${target.fileName}.css`);
  if (!fs.existsSync(cssPath)) {
    fs.writeFileSync(cssPath, '', 'utf8');
  }

  fs.copyFileSync(target.html, path.join(outDir, path.basename(target.html)));
}

async function main() {
  const selected = onlyTarget
    ? TARGETS.filter((t) => t.key === onlyTarget)
    : TARGETS;

  if (selected.length === 0) {
    console.error(`Unknown build target "${onlyTarget}". Expected "app" or "widget".`);
    process.exit(1);
  }

  if (!onlyTarget) {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
  fs.mkdirSync(outDir, { recursive: true });

  for (const target of selected) {
    await buildTarget(target);
  }

  console.log(`Built dist-renderer/ (${selected.map((t) => t.key).join(', ')})`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
