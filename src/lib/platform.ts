/// <reference types="vite/client" />
import { Capacitor } from "@capacitor/core";

export function isNativeMobileApp(): boolean {
  try {
    if (Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // Capacitor not available
  }
  if (typeof window !== "undefined" && window.location.protocol === "capacitor:") {
    return true;
  }
  if (import.meta.env.VITE_MOBILE_APP === "true") {
    return true;
  }
  if (typeof navigator !== "undefined" && /; wv\)/i.test(navigator.userAgent)) {
    return true;
  }
  return false;
}

export function isMobilePlatform(): boolean {
  if (isNativeMobileApp()) {
    return true;
  }
  if (typeof navigator !== "undefined") {
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(
      navigator.userAgent
    );
  }
  return false;
}

export function shouldEnableTurnstile(): boolean {
  // A configured site key means the CAPTCHA is mandatory. This deliberately does
  // NOT depend on the platform: a browser must never be able to silently skip
  // the CAPTCHA just by claiming to be the native app.
  return Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);
}

export function shouldShowTurnstileWidget(): boolean {
  // The Turnstile widget cannot be rendered inside the native (Capacitor)
  // WebView. There the request is sent without a token and the server applies
  // its documented native exemption (ALLOW_NATIVE_CAPTCHA_EXEMPTION).
  return shouldEnableTurnstile() && !isNativeMobileApp();
}
