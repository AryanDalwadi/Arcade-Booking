import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import type { Login, OtpSend, OtpVerify, User, UserRole } from '@arcade/contracts';
import { api } from './api';

const TOKEN_KEY = 'arcade.site.token';
const USER_KEY = 'arcade.site.user';
const roles = new Set<UserRole>(['CUSTOMER', 'STAFF', 'ADMIN']);

export type SessionUser = Pick<User, 'id' | 'displayName' | 'email' | 'phone' | 'roles'>;

type AuthValue = {
  user: SessionUser | null;
  token: string | null;
  login: (input: Login) => Promise<void>;
  sendOtp: (input: OtpSend) => Promise<{ sent: boolean; expiresIn: number; isNewUser: boolean; otp?: string }>;
  verifyOtp: (input: OtpVerify) => Promise<void>;
  setSessionUser: (user: SessionUser) => void;
  logout: () => void;
};

const AuthContext = createContext<AuthValue | null>(null);

function readUser(): SessionUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw || !localStorage.getItem(TOKEN_KEY)) return null;
    const user = JSON.parse(raw) as Partial<SessionUser>;
    if (!user.id || !user.displayName || !Array.isArray(user.roles)) return null;
    if (!user.roles.every((role) => roles.has(role))) return null;
    return user as SessionUser;
  } catch {
    return null;
  }
}

function saveSession(token: string, user: SessionUser) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(readUser);
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));

  const applySession = useCallback((session: { token: string; user: SessionUser }) => {
    saveSession(session.token, session.user);
    setToken(session.token);
    setUser(session.user);
  }, []);
  const login = useCallback(async (input: Login) => {
    applySession(await api<{ token: string; user: SessionUser }>('/api/identity/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }));
  }, [applySession]);
  const sendOtp = useCallback((input: OtpSend) => {
    return api<{ sent: boolean; expiresIn: number; isNewUser: boolean; otp?: string }>('/api/identity/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }, []);
  const verifyOtp = useCallback(async (input: OtpVerify) => {
    applySession(await api<{ token: string; user: SessionUser }>('/api/identity/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify(input),
    }));
  }, [applySession]);
  const setSessionUser = useCallback((next: SessionUser) => {
    localStorage.setItem(USER_KEY, JSON.stringify(next));
    setUser(next);
  }, []);
  const logout = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo<AuthValue>(() => ({
    user,
    token,
    login,
    sendOtp,
    verifyOtp,
    setSessionUser,
    logout,
  }), [token, user, login, sendOtp, verifyOtp, setSessionUser, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('Auth is missing');
  return value;
}
