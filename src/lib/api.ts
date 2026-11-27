import { isMobilePlatform, isNativeMobileApp } from "./platform";
import {
  clearNativeRefreshToken,
  getNativeDeviceName,
  getNativeRefreshToken,
  getOrCreateNativeDeviceId,
  setNativeRefreshToken,
} from "./secure-storage";

export interface RefreshedSessionUser {
  uid: string;
  email: string;
  nickname: string;
  partnerId: string | null;
}

export interface RefreshSessionResult {
  ok: boolean;
  unauthorized?: boolean;
  token?: string;
  user?: RefreshedSessionUser;
}

interface AuthSessionHandlers {
  onSessionRefreshed?: (token: string, user?: RefreshedSessionUser) => void;
  onSessionRevoked?: () => void;
}

let sessionHandlers: AuthSessionHandlers = {};
let refreshInFlight: Promise<RefreshSessionResult> | null = null;

export function setAuthSessionHandlers(handlers: AuthSessionHandlers): void {
  sessionHandlers = handlers;
}

export function getApiBaseUrl(): string {
  const stored = typeof localStorage !== "undefined" ? localStorage.getItem("api_base_url") : null;
  const base = stored || import.meta.env.VITE_API_BASE_URL || "";
  return base.trim().replace(/\/$/, "");
}

export function setApiBaseUrl(url: string): void {
  const cleaned = url.trim().replace(/\/$/, "");
  if (cleaned) {
    localStorage.setItem("api_base_url", cleaned);
  } else {
    localStorage.removeItem("api_base_url");
  }
}

export function apiUrl(path: string): string {
  if (path.startsWith("http://") || path.startsWith("https://")) {
    return path;
  }
  const base = getApiBaseUrl();
  if (!base) return path;
  return `${base}${path.startsWith("/") ? path : `/${path}`}`;
}

export function resolveMediaUrl(url?: string): string {
  if (!url) return "";
  if (
    url.startsWith("http://") ||
    url.startsWith("https://") ||
    url.startsWith("data:") ||
    url.startsWith("blob:")
  ) {
    return url;
  }
  if (url.startsWith("/")) {
    return `${getApiBaseUrl()}${url}`;
  }
  return url;
}

function buildRequestHeaders(inputHeaders?: HeadersInit): Headers {
  const headers = new Headers(inputHeaders || {});
  // Informational only. This header is fully client controlled and must NEVER
  // be used by the server for authorization or for skipping the CAPTCHA.
  headers.set("X-Client-Platform", isMobilePlatform() ? "mobile" : "web");
  return headers;
}

/**
 * Exchanges the native Keystore-backed refresh token for a fresh Access JWT
 * and a rotated refresh token. Uses a single-flight lock so concurrent 401/403
 * responses share one refresh request and never trigger rotation reuse errors.
 */
export async function refreshNativeSession(): Promise<RefreshSessionResult> {
  if (!isNativeMobileApp()) {
    return { ok: false, unauthorized: true };
  }

  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async (): Promise<RefreshSessionResult> => {
    try {
      const [refreshToken, deviceId, deviceName] = await Promise.all([
        getNativeRefreshToken(),
        getOrCreateNativeDeviceId(),
        getNativeDeviceName(),
      ]);

      if (!refreshToken || !deviceId) {
        return { ok: false, unauthorized: true };
      }

      const headers = buildRequestHeaders({ "Content-Type": "application/json" });
      const res = await fetch(apiUrl("/api/auth/refresh"), {
        method: "POST",
        headers,
        body: JSON.stringify({ refreshToken, deviceId, deviceName }),
      });

      if (res.ok) {
        const data = await res.json();
        if (typeof data?.token === "string" && data.token) {
          if (typeof data?.refreshToken === "string" && data.refreshToken) {
            await setNativeRefreshToken(data.refreshToken);
          }
          try {
            localStorage.setItem("token", data.token);
          } catch {
            // Ignore storage errors
          }
          sessionHandlers.onSessionRefreshed?.(data.token, data.user);
          return { ok: true, token: data.token, user: data.user };
        }
        return { ok: false, unauthorized: false };
      }

      if (res.status === 401 || res.status === 403) {
        await clearNativeRefreshToken();
        sessionHandlers.onSessionRevoked?.();
        return { ok: false, unauthorized: true };
      }

      // Transient server error (5xx / 429): keep local credentials intact.
      return { ok: false, unauthorized: false };
    } catch {
      // Network offline or timeout: keep local credentials intact.
      return { ok: false, unauthorized: false };
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

const NON_REFRESHABLE_AUTH_PATHS = new Set([
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/registration-status",
  "/api/auth/refresh",
  "/api/auth/logout",
]);

function extractPathOnly(path: string): string {
  try {
    if (path.startsWith("http://") || path.startsWith("https://")) {
      return new URL(path).pathname;
    }
    return path.split("?")[0];
  } catch {
    return path;
  }
}

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = buildRequestHeaders(options.headers);
  const res = await fetch(apiUrl(path), {
    ...options,
    headers,
  });

  if (
    (res.status === 401 || res.status === 403) &&
    isNativeMobileApp() &&
    headers.has("Authorization") &&
    !NON_REFRESHABLE_AUTH_PATHS.has(extractPathOnly(path))
  ) {
    const refreshed = await refreshNativeSession();
    if (refreshed.ok && refreshed.token) {
      const retryHeaders = buildRequestHeaders(options.headers);
      retryHeaders.set("Authorization", `Bearer ${refreshed.token}`);
      return fetch(apiUrl(path), {
        ...options,
        headers: retryHeaders,
      });
    }
  }

  return res;
}
