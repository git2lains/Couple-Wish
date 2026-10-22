#!/usr/bin/env node
/**
 * Installs the Android command line tools + the SDK packages required by
 * `android/variables.gradle` (compileSdk 36 / build-tools 36), then prints the
 * environment variables you need to export.
 *
 *   node scripts/setup-android-sdk.mjs
 *
 * Overrides:
 *   ANDROID_HOME      target SDK directory (auto-detected on Windows/macOS)
 *   ANDROID_SDK_TOOLS_VERSION  command line tools version to download
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { homedir, platform } from 'node:os';
import { join, resolve } from 'node:path';

const isWindows = platform() === 'win32';
const root = resolve(import.meta.dirname, '..');

const TOOLS_VERSIONS = [
  process.env.ANDROID_SDK_TOOLS_VERSION,
  '13114758',
  '11076708',
].filter(Boolean);

function defaultSdkDir() {
  if (isWindows) return join(homedir(), 'AppData', 'Local', 'Android', 'Sdk');
  if (platform() === 'darwin') return join(homedir(), 'Library', 'Android', 'sdk');
  return join(homedir(), 'Android', 'Sdk');
}

const sdkDir = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || defaultSdkDir();
const toolsRoot = join(sdkDir, 'cmdline-tools', 'latest');

function run(cmd, args, opts = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const res = spawnSync(cmd, args, {
    stdio: 'inherit',
    shell: isWindows,
    cwd: opts.cwd,
    env: { ...process.env, ...(opts.env || {}) },
  });
  return res.status ?? 1;
}

async function download(url, dest) {
  console.log(`Downloading ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest));
}

async function extractZip(zipPath, outDir) {
  console.log(`Extracting to ${outDir}`);
  if (isWindows) {
    // PowerShell is available on every supported Windows version
    const ps = run('powershell', [
      '-NoProfile',
      '-Command',
      `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${outDir}' -Force`,
    ]);
    if (ps !== 0) throw new Error('Failed to extract the archive');
    return;
  }
  const code = run('unzip', ['-q', '-o', zipPath, '-d', outDir]);
  if (code !== 0) throw new Error('Failed to extract the archive');
}

console.log('=== Couple Wish - Android SDK setup ===\n');
console.log('Target SDK directory:', sdkDir);

if (existsSync(join(toolsRoot, 'bin', isWindows ? 'sdkmanager.bat' : 'sdkmanager'))) {
  console.log('Command line tools already present, skipping download.');
} else {
  mkdirSync(join(sdkDir, 'cmdline-tools'), { recursive: true });

  const tmpZip = join(sdkDir, 'cmdline-tools.zip');
  const tmpExtract = join(sdkDir, 'cmdline-tools', '.tmp');

  let installed = false;
  for (const version of TOOLS_VERSIONS) {
    const url = `https://dl.google.com/android/repository/commandlinetools-${
      isWindows ? 'win' : platform() === 'darwin' ? 'mac' : 'linux'
    }-${version}_latest.zip`;
    try {
      await download(url, tmpZip);
      await extractZip(tmpZip, tmpExtract);

      // The archive contains a `cmdline-tools/` folder that has to end up as
      // `cmdline-tools/latest/`.
      const extracted = join(tmpExtract, 'cmdline-tools');
      if (!existsSync(extracted)) {
        throw new Error('Unexpected archive layout');
      }
      rmSync(toolsRoot, { recursive: true, force: true });
      renameSync(extracted, toolsRoot);
      rmSync(tmpExtract, { recursive: true, force: true });
      rmSync(tmpZip, { force: true });
      installed = true;
      break;
    } catch (err) {
      console.warn(`  version ${version} failed: ${err.message}`);
    }
  }

  if (!installed) {
    console.error(
      '\nCould not download the Android command line tools automatically.\n' +
        'Download them manually from https://developer.android.com/studio#command-tools\n' +
        `and unzip them to ${join(sdkDir, 'cmdline-tools', 'latest')}.`
    );
    process.exit(1);
  }
}

const sdkmanager = join(toolsRoot, 'bin', isWindows ? 'sdkmanager.bat' : 'sdkmanager');
console.log('\nsdkmanager:', sdkmanager);

const env = { ANDROID_HOME: sdkDir, ANDROID_SDK_ROOT: sdkDir, JAVA_HOME: process.env.JAVA_HOME };

// Accept the SDK licenses non-interactively
const licenseInput = Array.from({ length: 30 }, () => 'y').join('\n');
const license = spawnSync(sdkmanager, ['--licenses'], {
  input: licenseInput,
  encoding: 'utf8',
  shell: isWindows,
  env: { ...process.env, ...env },
});
console.log('licenses exit code:', license.status);

const packages = ['platform-tools', 'platforms;android-36', 'build-tools;36.0.0'];
console.log('\nInstalling SDK packages:', packages.join(', '));
const install = run(sdkmanager, packages, { env });

if (install !== 0) {
  console.warn('\nSome packages failed to install. The build may still work if the');
  console.warn('required platform is already present. Continuing anyway.');
}

console.log('\nInstalled packages:');
run(sdkmanager, ['--list_installed'], { env });

console.log('\n=== Done ===');
console.log('Add the SDK to your environment:');
console.log(`  ANDROID_HOME=${sdkDir}`);
console.log(`  ANDROID_SDK_ROOT=${sdkDir}`);
console.log(`  PATH+=${join(sdkDir, 'platform-tools')}`);
console.log('\nThen run:  npm run build:apk');
