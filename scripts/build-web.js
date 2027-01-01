// Builds the phone version of the Today widget into dist-web/.
//
// Bundles web/web-api.ts to dist-web/web-api.js, ensures the React widget
// bundle (dist-renderer/widget.js + widget.css) is built, copies web assets,
// and optionally copies your current data from the PC app into dist-web/seed.json.
//
//   node scripts/build-web.js
//   STUDY_TRACKER_DATA=path/to/data.json node scripts/build-web.js

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist-web');
const rendererOut = path.join(root, 'dist-renderer');

function appDataFile() {
  if (process.env.STUDY_TRACKER_DATA) return process.env.STUDY_TRACKER_DATA;
  // Where Electron keeps userData for productName "Study Tracker".
  const base = process.platform === 'win32'
    ? (process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'))
    : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : (process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'));
  return path.join(base, 'Study Tracker', 'data.json');
}

function ensureWidgetRenderer() {
  const jsPath = path.join(rendererOut, 'widget.js');
  const cssPath = path.join(rendererOut, 'widget.css');
  if (fs.existsSync(jsPath) && fs.existsSync(cssPath)) return;
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-renderer.mjs'), '--only=widget'], {
    cwd: root,
    stdio: 'inherit',
  });
}

function loadLogicModule() {
  const logicJs = path.join(root, 'dist-electron', 'src', 'shared', 'logic.js');
  if (!fs.existsSync(logicJs)) {
    const tscBin = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');
    execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.electron.json'], {
      cwd: root,
      stdio: 'inherit',
    });
  }
  return require(logicJs);
}

async function bundleWebApi() {
  const { build } = await import('vite');
  await build({
    configFile: false,
    root,
    base: './',
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
    },
    build: {
      outDir: out,
      emptyOutDir: false,
      sourcemap: false,
      minify: 'esbuild',
      lib: {
        entry: path.join(root, 'web', 'web-api.ts'),
        name: 'StudyTrackerWebApi',
        formats: ['iife'],
        fileName: () => 'web-api.js',
      },
      rollupOptions: {
        output: {
          inlineDynamicImports: true,
        },
      },
    },
    logLevel: 'warn',
  });
}

async function main() {
  ensureWidgetRenderer();

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  await bundleWebApi();

  const copies = [
    [path.join(rendererOut, 'widget.js'), 'widget.js'],
    [path.join(rendererOut, 'widget.css'), 'widget.css'],
    [path.join(root, 'web', 'index.html'), 'index.html'],
    [path.join(root, 'web', 'mobile.css'), 'mobile.css'],
  ];
  for (const [from, to] of copies) {
    fs.copyFileSync(from, path.join(out, to));
  }

  // Capacitor's JS runtime, so the page can reach the native notification.
  // Without it (Capacitor not installed) the page still works, just with no notification.
  const capJs = path.join(root, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js');
  if (fs.existsSync(capJs)) fs.copyFileSync(capJs, path.join(out, 'capacitor.js'));
  else fs.writeFileSync(path.join(out, 'capacitor.js'), '// Capacitor not installed\n');

  const dataFile = appDataFile();
  let summary;
  if (!fs.existsSync(dataFile)) {
    summary = `WARNING: no data file at ${dataFile}. The phone app will start empty.`;
  } else {
    const Logic = loadLogicModule();
    const result = Logic.validateData(JSON.parse(fs.readFileSync(dataFile, 'utf8')));
    if (!result.ok) {
      console.error(`Your data file isn't valid, so it wasn't bundled: ${result.error}`);
      process.exit(1);
    }
    const seed = { seededAt: new Date().toISOString(), data: result.data };
    fs.writeFileSync(path.join(out, 'seed.json'), JSON.stringify(seed));
    const d = result.data;
    summary = `Bundled your schedule from ${dataFile}: ${d.goals.length} goals, `
      + `${(d.schedules || []).length} schedules, ${d.entries.length} logged entries, ${(d.tasks || []).length} tasks.`;
  }

  console.log(`Built ${path.relative(root, out)}/`);
  console.log(summary);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
