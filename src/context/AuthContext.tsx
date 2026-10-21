import React, { createContext, useContext, useEffect, useState } from "react";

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
  turnstileSiteKey: string;
}

const AuthContext = createContext<AuthContextType>({
  token: null,
  appUser: null,
  loading: true,
  login: () => {},
  logout: () => {},
  refreshUser: async () => {},
  turnstileSiteKey: "",
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState<string>("");

  const fetchUser = async (currentToken: string) => {
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${currentToken}` }
      });
      if (res.ok) {
        const data = await res.json();
        setAppUser(data);
      } else {
        logout();
      }
    } catch {
      logout();
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetch('/api/auth/config')
      .then(res => res.json())
      .then(data => setTurnstileSiteKey(data.turnstileSiteKey || ''))
      .catch(() => setTurnstileSiteKey(''));

    if (token) {
      fetchUser(token);
    } else {
      setAppUser(null);
      setLoading(false);
    }
  }, [token]);

  const login = (newToken: string, user: AppUser) => {
    localStorage.setItem('token', newToken);
    setToken(newToken);
    setAppUser(user);
  };

  const logout = () => {
    localStorage.removeItem('token');
    setToken(null);
    setAppUser(null);
  };

  const refreshUser = async () => {
    if (token) {
      await fetchUser(token);
    }
  };

  return (
    <AuthContext.Provider value={{ token, appUser, loading, login, logout, refreshUser, turnstileSiteKey }}>
        {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
