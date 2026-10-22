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
  return !isMobilePlatform() && Boolean(import.meta.env.VITE_TURNSTILE_SITE_KEY);
}
