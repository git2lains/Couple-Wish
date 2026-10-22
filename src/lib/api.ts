import { isMobilePlatform } from "./platform";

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

export async function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  // Informational only. This header is fully client controlled and must NEVER
  // be used by the server for authorization or for skipping the CAPTCHA.
  headers.set("X-Client-Platform", isMobilePlatform() ? "mobile" : "web");

  return fetch(apiUrl(path), {
    ...options,
    headers,
  });
}
