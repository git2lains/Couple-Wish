import { Capacitor, registerPlugin } from "@capacitor/core";
import { isNativeMobileApp } from "./platform";

interface SecureStoragePlugin {
  set(options: { key: string; value: string }): Promise<void>;
  get(options: { key: string }): Promise<{ value: string | null }>;
  remove(options: { key: string }): Promise<void>;
  clear(): Promise<void>;
  getDeviceName(): Promise<{ name: string }>;
}

const SecureStorage = registerPlugin<SecureStoragePlugin>("SecureStorage");

const REFRESH_TOKEN_KEY = "native_refresh_token";
const DEVICE_ID_KEY = "native_device_id";

function hasNativeSecureStorage(): boolean {
  if (!isNativeMobileApp()) return false;
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("SecureStorage");
  } catch {
    return false;
  }
}

function generateDeviceId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return `cw_${out}`;
}

async function readNativeKey(key: string): Promise<string | null> {
  if (!isNativeMobileApp()) return null;
  if (hasNativeSecureStorage()) {
    try {
      const { value } = await SecureStorage.get({ key });
      return typeof value === "string" && value.trim() !== "" ? value : null;
    } catch {
      return null;
    }
  }
  return null;
}

async function writeNativeKey(key: string, value: string): Promise<void> {
  if (!isNativeMobileApp()) return;
  if (hasNativeSecureStorage()) {
    try {
      await SecureStorage.set({ key, value });
    } catch {
      // Ignore native storage errors so UI never crashes
    }
  }
}

async function removeNativeKey(key: string): Promise<void> {
  if (!isNativeMobileApp()) return;
  if (hasNativeSecureStorage()) {
    try {
      await SecureStorage.remove({ key });
    } catch {
      // Ignore
    }
  }
}

export async function getOrCreateNativeDeviceId(): Promise<string | null> {
  if (!isNativeMobileApp() || !hasNativeSecureStorage()) return null;
  const existing = await readNativeKey(DEVICE_ID_KEY);
  if (existing) return existing;

  const created = generateDeviceId();
  await writeNativeKey(DEVICE_ID_KEY, created);
  return created;
}

export async function getNativeDeviceName(): Promise<string | undefined> {
  if (!isNativeMobileApp() || !hasNativeSecureStorage()) return undefined;
  try {
    const res = await SecureStorage.getDeviceName();
    return res?.name || undefined;
  } catch {
    return undefined;
  }
}

export async function getNativeRefreshToken(): Promise<string | null> {
  return readNativeKey(REFRESH_TOKEN_KEY);
}

export async function setNativeRefreshToken(token?: string | null): Promise<void> {
  if (!token) return;
  await writeNativeKey(REFRESH_TOKEN_KEY, token);
}

export async function clearNativeRefreshToken(): Promise<void> {
  await removeNativeKey(REFRESH_TOKEN_KEY);
}

/**
 * Returns `{ deviceId, deviceName }` on the native mobile app, or `{}` on web.
 */
export async function getNativeDeviceMetadata(): Promise<{
  deviceId?: string;
  deviceName?: string;
}> {
  if (!isNativeMobileApp()) return {};
  const [deviceId, deviceName] = await Promise.all([
    getOrCreateNativeDeviceId(),
    getNativeDeviceName(),
  ]);
  return {
    ...(deviceId ? { deviceId } : {}),
    ...(deviceName ? { deviceName } : {}),
  };
}
