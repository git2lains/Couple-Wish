import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { apiFetch, refreshNativeSession, setAuthSessionHandlers } from "../lib/api";
import { isNativeMobileApp } from "../lib/platform";
import {
  clearNativeRefreshToken,
  getNativeRefreshToken,
  getOrCreateNativeDeviceId,
  setNativeRefreshToken,
} from "../lib/secure-storage";

interface AppUser {
  uid: string;
  email: string;
  nickname: string;
  partnerId: string | null;
}

interface AuthContextType {
  token: string | null;
  appUser: AppUser | null;
  loading: boolean;
  login: (token: string, user: AppUser, refreshToken?: string) => void;
  logout: () => void;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  token: null,
  appUser: null,
  loading: true,
  login: () => {},
  logout: () => {},
  refreshUser: async () => {},
});

const TOKEN_STORAGE_KEY = "token";
const CACHED_USER_STORAGE_KEY = "cached_app_user";

function readCachedUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(CACHED_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.uid === "string" && typeof parsed.email === "string") {
      return {
        uid: parsed.uid,
        email: parsed.email,
        nickname: String(parsed.nickname || "User"),
        partnerId: parsed.partnerId ?? null,
      };
    }
  } catch {
    // Ignore storage / parse errors
  }
  return null;
}

function writeCachedUser(user: AppUser | null): void {
  try {
    if (user) {
      localStorage.setItem(CACHED_USER_STORAGE_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(CACHED_USER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // The bearer token lives in localStorage: the Capacitor WebView and the
  // Authorization header design depend on it. On native Android, the long-lived
  // refresh token is stored separately in Android Keystore via SecureStorage.
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [appUser, setAppUser] = useState<AppUser | null>(() =>
    token ? readCachedUser() : null
  );
  const [loading, setLoading] = useState(true);
  const bootstrappedRef = useRef(false);

  const clearLocalSession = useCallback(() => {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      localStorage.removeItem(CACHED_USER_STORAGE_KEY);
    } catch {
      // Storage can be unavailable (private mode); in-memory state is still cleared.
    }
    setToken(null);
    setAppUser(null);
  }, []);

  const logout = useCallback(() => {
    if (isNativeMobileApp()) {
      // Best-effort server-side revocation of this device's refresh session.
      void (async () => {
        try {
          const [refreshToken, deviceId] = await Promise.all([
            getNativeRefreshToken(),
            getOrCreateNativeDeviceId(),
          ]);
          if (refreshToken && deviceId) {
            await apiFetch("/api/auth/logout", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ refreshToken, deviceId }),
            });
          }
        } catch {
          // Ignore network errors during logout; local credentials are still cleared.
        } finally {
          await clearNativeRefreshToken();
        }
      })();
    }
    clearLocalSession();
  }, [clearLocalSession]);

  useEffect(() => {
    setAuthSessionHandlers({
      onSessionRefreshed: (newToken, user) => {
        setToken(newToken);
        if (user) {
          setAppUser(user);
          writeCachedUser(user);
        }
      },
      onSessionRevoked: () => {
        clearLocalSession();
      },
    });
    return () => {
      setAuthSessionHandlers({});
    };
  }, [clearLocalSession]);

  const fetchUser = useCallback(
    async (currentToken: string) => {
      try {
        const res = await apiFetch("/api/auth/me", {
          headers: { Authorization: `Bearer ${currentToken}` },
        });
        if (res.ok) {
          const data = await res.json();
          setAppUser(data);
          writeCachedUser(data);
        } else if (res.status === 401 || res.status === 403) {
          // Explicit auth rejection (and on native, apiFetch already attempted a
          // silent refresh and failed): drop local session now.
          clearLocalSession();
          if (isNativeMobileApp()) {
            void clearNativeRefreshToken();
          }
        }
        // For transient 5xx responses, keep existing local session intact so
        // temporary server hiccups do not log the user out.
      } catch {
        // Network offline / timeout: keep local session intact instead of logging out.
      } finally {
        setLoading(false);
      }
    },
    [clearLocalSession]
  );

  useEffect(() => {
    let cancelled = false;

    const initSession = async () => {
      if (token) {
        await fetchUser(token);
        return;
      }

      // On native Android, if WebView localStorage was cleared by the OS but
      // the Android Keystore refresh token still exists, restore the session.
      if (!bootstrappedRef.current && isNativeMobileApp()) {
        bootstrappedRef.current = true;
        const refreshed = await refreshNativeSession();
        if (cancelled) return;
        if (refreshed.ok && refreshed.token) {
          setToken(refreshed.token);
          if (refreshed.user) {
            setAppUser(refreshed.user);
            writeCachedUser(refreshed.user);
          }
          setLoading(false);
          return;
        }
      }

      if (!cancelled) {
        setAppUser(null);
        setLoading(false);
      }
    };

    void initSession();
    return () => {
      cancelled = true;
    };
  }, [token, fetchUser]);

  const login = useCallback((newToken: string, user: AppUser, newRefreshToken?: string) => {
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    } catch {
      // Ignore storage failures; the token still works for this session.
    }
    writeCachedUser(user);
    if (newRefreshToken && isNativeMobileApp()) {
      void setNativeRefreshToken(newRefreshToken);
    }
    setToken(newToken);
    setAppUser(user);
  }, []);

  const refreshUser = useCallback(async () => {
    if (token) {
      await fetchUser(token);
    }
  }, [token, fetchUser]);

  return (
    <AuthContext.Provider value={{ token, appUser, loading, login, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
