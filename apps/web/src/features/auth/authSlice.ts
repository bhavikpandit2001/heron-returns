import type { MeDto } from '@heron/shared';
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type AuthStatus = 'unknown' | 'signedIn' | 'signedOut';

interface AuthState {
  status: AuthStatus;
  user: MeDto | null;
}

const initialState: AuthState = { status: 'unknown', user: null };

/** The signed-in user. Filled from /auth/me and /auth/login (see authApi). */
export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    signedIn(state, action: PayloadAction<MeDto>) {
      state.status = 'signedIn';
      state.user = action.payload;
    },
    signedOut(state) {
      state.status = 'signedOut';
      state.user = null;
    },
    sessionExpired(state) {
      state.status = 'signedOut';
      state.user = null;
    },
  },
  selectors: {
    selectAuthStatus: (s) => s.status,
    selectUser: (s) => s.user,
  },
});

export const { signedIn, signedOut, sessionExpired } = authSlice.actions;
export const { selectAuthStatus, selectUser } = authSlice.selectors;
