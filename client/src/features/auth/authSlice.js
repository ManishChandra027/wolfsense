import { createSlice } from '@reduxjs/toolkit';

const authSlice = createSlice({
  name: 'auth',
  initialState: { status: 'unknown', user: null },
  reducers: {
    sessionAuthenticated: {
      prepare({ id, fullName, email, isEmailVerified, role, isSuspended, monitoringEnabled }) {
        return { payload: { id, fullName, email, isEmailVerified, role, isSuspended, monitoringEnabled } };
      },
      reducer(_state, { payload }) {
        return { status: 'authenticated', user: payload };
      },
    },
    sessionChecking: () => ({ status: 'unknown', user: null }),
    sessionEnded: () => ({ status: 'unauthenticated', user: null }),
    sessionUnavailable: () => ({ status: 'unavailable', user: null }),
  },
});

export const { sessionAuthenticated, sessionChecking, sessionEnded, sessionUnavailable } = authSlice.actions;
export default authSlice.reducer;
