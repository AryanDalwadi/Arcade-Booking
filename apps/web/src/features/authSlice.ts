import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import type { ApiSuccess, StaffLogin, User, UserRole } from '@arcade/contracts';
import { api } from '../api';

export const AUTH_TOKEN_KEY = 'arcade.auth.token';
export const AUTH_USER_KEY = 'arcade.auth.user';

export type SessionUser = Pick<User, 'id' | 'displayName' | 'email' | 'roles'> & { staffCode?: string | null };
type Session = { token: string; user: SessionUser };
const validRoles = new Set<UserRole>(['CUSTOMER', 'STAFF', 'ADMIN']);

type AuthState = {
  user: SessionUser | null;
  token: string | null;
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  error: string | null;
};

function readSession(): Session | null {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_KEY);
    const rawUser = localStorage.getItem(AUTH_USER_KEY);
    if (!token || !rawUser) return null;
    const user = JSON.parse(rawUser) as Partial<SessionUser>;
    if (
      !user.id || !user.displayName || !Array.isArray(user.roles) ||
      !user.roles.every((role) => validRoles.has(role))
    ) return null;
    return { token, user: user as SessionUser };
  } catch {
    return null;
  }
}

function persistSession(session: Session): void {
  localStorage.setItem(AUTH_TOKEN_KEY, session.token);
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(session.user));
}

function removeSession(): void {
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(AUTH_USER_KEY);
}

function initialState(): AuthState {
  const savedSession = readSession();
  return {
    user: savedSession?.user ?? null,
    token: savedSession?.token ?? null,
    status: 'idle',
    error: null,
  };
}

export const login = createAsyncThunk<Session, StaffLogin>(
  'auth/login',
  async (credentials) => {
    const response = await api<ApiSuccess<Session>>('/api/identity/auth/staff-login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    persistSession(response.data);
    return response.data;
  },
);

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    logout(state) {
      state.user = null;
      state.token = null;
      state.status = 'idle';
      state.error = null;
      removeSession();
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(login.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(login.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.token = action.payload.token;
        state.user = action.payload.user;
      })
      .addCase(login.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message ?? 'Authentication failed';
      });
  },
});

export const { logout } = authSlice.actions;
export default authSlice.reducer;
