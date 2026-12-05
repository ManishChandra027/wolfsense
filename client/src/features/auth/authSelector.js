export const selectAuth = (state) => state.auth;
export const selectAuthStatus = (state) => state.auth.status;
export const selectAuthUser = (state) => state.auth.user;
export const selectEmailVerified = (state) => state.auth.user?.isEmailVerified === true;
