import { createContext, useContext, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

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
  login: (token: string, user: AppUser) => void;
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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  // The bearer token lives in localStorage: the Capacitor WebView and the
  // Authorization header design depend on it. It is never written to the
  // console and it is dropped as soon as the server rejects it.
  const [token, setToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  const logout = () => {
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Storage can be unavailable (private mode); the in-memory state is
      // still cleared below.
    }
    setToken(null);
    setAppUser(null);
  };

  const fetchUser = async (currentToken: string) => {
    try {
      const res = await apiFetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${currentToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAppUser(data);
      } else {
        // 401/403 means the server rejected the token: drop it immediately
        // instead of keeping a token that is known to be invalid. Any other
        // failure leaves the session unusable, so the token goes as well.
        logout();
      }
    } catch {
      logout();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (token) {
      fetchUser(token);
    } else {
      setAppUser(null);
      setLoading(false);
    }
  }, [token]);

  const login = (newToken: string, user: AppUser) => {
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, newToken);
    } catch {
      // Ignore storage failures; the token still works for this session.
    }
    setToken(newToken);
    setAppUser(user);
  };

  const refreshUser = async () => {
    if (token) {
      await fetchUser(token);
    }
  };

  return (
    <AuthContext.Provider value={{ token, appUser, loading, login, logout, refreshUser }}>
        {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
