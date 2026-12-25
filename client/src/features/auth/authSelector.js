export const selectAuth = (state) => state.auth;
export const selectAuthStatus = (state) => state.auth.status;
export const selectAuthUser = (state) => state.auth.user;
export const selectEmailVerified = (state) => state.auth.user?.isEmailVerified === true;
export const selectIsAdmin = (state) => selectEmailVerified(state) && selectAuthUser(state).role === 'ADMIN';
