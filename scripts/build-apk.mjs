#!/usr/bin/env node
/**
 * Local Android APK build helper.
 *
 * Checks the local toolchain (JDK + Android SDK), builds the web bundle,
 * syncs the Capacitor Android project and runs Gradle.
 *
 *   node scripts/build-apk.mjs
 *
 * Environment:
 *   ANDROID_HOME / ANDROID_SDK_ROOT   Android SDK location (auto-detected on
 *                                      Windows/macOS if not set)
 *   VITE_API_BASE_URL                 Backend URL baked into the APK
 *   VITE_TURNSTILE_SITE_KEY           Turnstile site key baked into the APK
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const isWindows = platform() === 'win32';

function run(cmd, args, opts = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: isWindows,
    cwd: opts.cwd || root,
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (res.status !== 0) {
    console.error(`\nCommand failed: ${cmd} ${args.join(' ')}`);
    process.exit(res.status ?? 1);
  }
}

function detectAndroidSdk() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    isWindows
      ? join(homedir(), 'AppData', 'Local', 'Android', 'Sdk')
      : join(homedir(), 'Library', 'Android', 'sdk'),
    isWindows ? 'C:\\Android\\Sdk' : join(homedir(), 'Android', 'Sdk'),
  ].filter(Boolean);

  for (const dir of candidates) {
    if (existsSync(join(dir, 'platform-tools')) || existsSync(join(dir, 'cmdline-tools'))) {
      return dir;
    }
  }
  return null;
}

console.log('=== Couple Wish - local Android APK build ===\n');

// 1. Toolchain checks
const java = spawnSync(isWindows ? 'where' : 'which', ['java'], { encoding: 'utf8', shell: isWindows });
if (java.status !== 0) {
  console.error('Java not found. Install JDK 17 or 21 and set JAVA_HOME.');
  process.exit(1);
}
console.log('Java:', java.stdout.trim().split(/\r?\n/)[0]);

const sdk = detectAndroidSdk();
if (!sdk) {
  console.error(
    [
      'Android SDK not found.',
      'Install Android Studio (https://developer.android.com/studio) or the',
      'command line tools, then set ANDROID_HOME to the SDK directory.',
    ].join('\n')
  );
  process.exit(1);
}
console.log('Android SDK:', sdk);

const env = { ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };

// 2. Web bundle
run('npm', ['ci', '--no-audit', '--no-fund']);
run('npm', ['run', 'build']);

// 3. Capacitor sync
run('npx', ['cap', 'sync', 'android']);

// 4. Gradle
const gradlew = join(root, 'android', isWindows ? 'gradlew.bat' : 'gradlew');
if (!isWindows) {
  spawnSync('chmod', ['+x', join(root, 'android', 'gradlew')]);
}
run(gradlew, ['--no-daemon', 'assembleDebug'], { cwd: join(root, 'android'), env });

// 5. Collect
const apk = join(root, 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
if (!existsSync(apk)) {
  console.error(`APK not found at ${apk}`);
  process.exit(1);
}

const outDir = join(root, 'apk-output');
mkdirSync(outDir, { recursive: true });
const target = join(outDir, 'couple-wish.apk');
copyFileSync(apk, target);

console.log(`\nAPK ready: ${target} (${(statSync(target).size / 1024 / 1024).toFixed(1)} MB)`);
console.log('Install with: adb install -r apk-output/couple-wish.apk');
