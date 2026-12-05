import { createSlice } from '@reduxjs/toolkit';

const authSlice = createSlice({
  name: 'auth',
  initialState: { status: 'unknown', user: null },
  reducers: {},
});

export default authSlice.reducer;
