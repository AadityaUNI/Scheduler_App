// Builds the phone app (Android APK) with your current schedule inside.
//
//   npm run apk
//
// Needs Android Studio installed once (it brings the Android SDK and Java).
// Output: dist/StudyTracker-phone.apk. Copy it to the phone and open it.

const { execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const android = path.join(root, 'android');
const win = process.platform === 'win32';

function run(cmd, opts = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: root, ...opts });
}

function fail(msg) {
  console.error(`\n${msg}`);
  process.exit(1);
}

// ---------- Tools ----------

function findAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    win && path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk'),
    process.platform === 'darwin' && path.join(os.homedir(), 'Library', 'Android', 'sdk'),
    path.join(os.homedir(), 'Android', 'Sdk'),
  ];
  return candidates.find((p) => p && fs.existsSync(path.join(p, 'platform-tools'))) || null;
}

// Where the Android Studio installer says it put Android Studio (any drive).
function studioFromRegistry() {
  if (!win) return null;
  for (const key of ['HKLM\\SOFTWARE\\Android Studio', 'HKCU\\SOFTWARE\\Android Studio']) {
    try {
      const out = execSync(`reg query "${key}" /v Path`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      const m = /Path\s+REG_\w*SZ\s+(.+)/.exec(out);
      if (m) return m[1].trim();
    } catch (e) {
      // Key not there; try the next one.
    }
  }
  return null;
}

// Gradle needs Java 17+. Android Studio ships one in its "jbr" folder.
function findJava() {
  const studio = studioFromRegistry();
  const candidates = [
    process.env.JAVA_HOME,
    studio && path.join(studio, 'jbr'),
    win && 'C:\\Program Files\\Android\\Android Studio\\jbr',
    win && path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Android Studio', 'jbr'),
    process.platform === 'darwin' && '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    '/opt/android-studio/jbr',
  ];
  for (const home of candidates) {
    if (!home || !fs.existsSync(path.join(home, 'bin', win ? 'java.exe' : 'java'))) continue;
    const release = path.join(home, 'release');
    const m = fs.existsSync(release) && /JAVA_VERSION="(\d+)(?:\.(\d+))?/.exec(fs.readFileSync(release, 'utf8'));
    const major = m ? (m[1] === '1' ? Number(m[2]) : Number(m[1])) : 0;
    if (major >= 17) return home;
  }
  return null;
}

const sdk = findAndroidSdk();
const java = findJava();
if (!sdk || !java) {
  fail([
    'Android build tools not found.',
    !sdk && '  - Android SDK: install Android Studio (https://developer.android.com/studio), open it once and finish the setup wizard.',
    !java && '  - Java 17 or newer: comes with Android Studio (its "jbr" folder). Or set JAVA_HOME to a JDK 17+.',
  ].filter(Boolean).join('\n'));
}
if (!fs.existsSync(path.join(root, 'node_modules', '@capacitor', 'cli'))) {
  fail('Capacitor is not installed. Run:\n  npm install -D @capacitor/cli @capacitor/core @capacitor/android');
}

const env = { ...process.env, JAVA_HOME: java, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
console.log(`Android SDK: ${sdk}\nJava:        ${java}`);

// ---------- Build ----------

run('node scripts/build-web.js');

if (!fs.existsSync(android)) {
  run('npx cap add android', { env });
  // App icon from the desktop icon. Best effort: Capacitor's default icon is kept if this fails.
  try {
    fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
    fs.copyFileSync(path.join(root, 'build', 'icon.png'), path.join(root, 'assets', 'icon-only.png'));
    run('npx --yes @capacitor/assets generate --android --iconBackgroundColor "#0a0a0a" --iconBackgroundColorDark "#0a0a0a"', { env });
  } catch (e) {
    console.warn('Could not generate the app icon; using the default one.');
  }
}

fs.writeFileSync(path.join(android, 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);

// The bundled copy of your data must never be committed.
const ignore = path.join(android, 'app', '.gitignore');
const ignored = fs.existsSync(ignore) && fs.readFileSync(ignore, 'utf8');
if (!ignored || !ignored.includes('src/main/assets/public')) {
  fs.appendFileSync(ignore, '\n# Built web files (includes your data as seed.json)\nsrc/main/assets/public\n');
}

run('npx cap sync android', { env });
// Full path: Windows may be set not to run programs from the current folder.
const gradlew = path.join(android, win ? 'gradlew.bat' : 'gradlew');
run(`"${gradlew}" assembleDebug`, { cwd: android, env });

const apk = path.join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
const out = path.join(root, 'dist', 'StudyTracker-phone.apk');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.copyFileSync(apk, out);
console.log(`\nDone: ${path.relative(root, out)}\nCopy it to your phone and open it to install.`);
