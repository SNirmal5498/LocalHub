import React, { createContext, useContext, useState, useEffect } from 'react';
import { User } from '../types/index.js';
import { api, clearAuthTokens, setAuthTokens } from '../services/api.js';

interface AuthContextType {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  login: (
    email: string,
    password: string
  ) => Promise<{ success: boolean; message?: string; data?: { token: string; refreshToken?: string; user: User } }>;
  register: (
    data: any
  ) => Promise<{ success: boolean; message?: string; data?: { token: string; refreshToken?: string; user: User } }>;
  logout: () => void;
  updateUser: (updatedUser: User) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem('localhub_token'));
  const [isLoading, setIsLoading] = useState<boolean>(true);

  useEffect(() => {
    const handleAuthExpired = () => {
      clearAuthTokens();
      localStorage.removeItem('localhub_selected_business_id');
      setToken(null);
      setUser(null);
    };

    const handleTokenRefreshed = (event: Event) => {
      const detail = (event as CustomEvent<{ token?: string; user?: User }>).detail;
      if (detail?.token) {
        setToken(detail.token);
      }
      if (detail?.user) {
        setUser(detail.user);
      }
    };

    window.addEventListener('localhub:auth-expired', handleAuthExpired);
    window.addEventListener('localhub:token-refreshed', handleTokenRefreshed);
    return () => {
      window.removeEventListener('localhub:auth-expired', handleAuthExpired);
      window.removeEventListener('localhub:token-refreshed', handleTokenRefreshed);
    };
  }, []);

  useEffect(() => {
    let active = true;
    async function loadUser() {
      if (!token) {
        setIsLoading(false);
        return;
      }
      try {
        const res = await api.getMe();
        if (!active) return;
        if (res.success && res.data) {
          setUser(res.data);
        } else {
          clearAuthTokens();
          setToken(null);
          setUser(null);
        }
      } catch {
        if (!active) return;
        clearAuthTokens();
        setToken(null);
        setUser(null);
      } finally {
        if (active) setIsLoading(false);
      }
    }
    loadUser();
    return () => {
      active = false;
    };
  }, [token]);

  const login = async (email: string, password: string) => {
    const res = await api.login({ email, password });
    if (res.success && res.data) {
      setAuthTokens(res.data.token, res.data.refreshToken);
      setToken(res.data.token);
      setUser(res.data.user);
      return { success: true, data: res.data };
    }
    return { success: false, message: res.message || 'Login failed' };
  };

  const register = async (data: any) => {
    const res = await api.register(data);
    if (res.success && res.data) {
      setAuthTokens(res.data.token, res.data.refreshToken);
      setToken(res.data.token);
      setUser(res.data.user);
      return { success: true, data: res.data };
    }
    return { success: false, message: res.message || 'Registration failed' };
  };

  const logout = () => {
    const refreshToken = localStorage.getItem('localhub_refresh_token');
    clearAuthTokens();
    localStorage.removeItem('localhub_selected_business_id');
    setToken(null);
    setUser(null);
    if (refreshToken) {
      void api.logout(refreshToken);
    }
  };

  const updateUser = (updatedUser: User) => {
    setUser(updatedUser);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isLoading,
        login,
        register,
        logout,
        updateUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
