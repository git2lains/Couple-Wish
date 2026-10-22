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

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);

  const fetchUser = async (currentToken: string) => {
    try {
      const res = await apiFetch('/api/auth/me', {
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
    <AuthContext.Provider value={{ token, appUser, loading, login, logout, refreshUser }}>
        {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
