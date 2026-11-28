// Builds the phone version of the Today widget into dist-web/.
//
// Copies the widget files and the phone shim, then copies your current data
// from the PC app into dist-web/seed.json so the installed app starts with your
// schedule. dist-web/ is git-ignored: your data is never committed.
//
//   node scripts/build-web.js
//   STUDY_TRACKER_DATA=path/to/data.json node scripts/build-web.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const Logic = require('../src/logic.js');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist-web');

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

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const copies = [
  ['src/logic.js', 'logic.js'],
  ['src/widget.js', 'widget.js'],
  ['src/widget.css', 'widget.css'],
  ['web/index.html', 'index.html'],
  ['web/web-api.js', 'web-api.js'],
  ['web/mobile.css', 'mobile.css'],
];
for (const [from, to] of copies) fs.copyFileSync(path.join(root, from), path.join(out, to));

const dataFile = appDataFile();
let summary;
if (!fs.existsSync(dataFile)) {
  summary = `WARNING: no data file at ${dataFile}. The phone app will start empty.`;
} else {
  const result = Logic.validateData(JSON.parse(fs.readFileSync(dataFile, 'utf8')));
  if (!result.ok) {
    console.error(`Your data file isn't valid, so it wasn't bundled: ${result.error}`);
    process.exit(1);
  }
  const seed = { seededAt: new Date().toISOString(), data: result.data };
  fs.writeFileSync(path.join(out, 'seed.json'), JSON.stringify(seed));
  const d = result.data;
  summary = `Bundled your schedule from ${dataFile}: ${d.goals.length} goals, `
    + `${(d.schedules || []).length} schedules, ${d.entries.length} logged entries.`;
}

console.log(`Built ${path.relative(root, out)}/`);
console.log(summary);
