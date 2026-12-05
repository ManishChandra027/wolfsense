import { Route, Routes } from 'react-router-dom';
import Dashboard from '../pages/Dashboard.jsx';
import ForgotPassword from '../pages/ForgotPassword.jsx';
import Home from '../pages/Home.jsx';
import Login from '../pages/Login.jsx';
import NotFound from '../pages/NotFound.jsx';
import ResetPassword from '../pages/ResetPassword.jsx';
import Signup from '../pages/Signup.jsx';
import VerifyEmail from '../pages/VerifyEmail.jsx';
import VerifyResetOtp from '../pages/VerifyResetOtp.jsx';
import AuthGuard from './AuthGuard.jsx';

export default function AppRouter() {
  return (
    <Routes>
      <Route path="/" element={<Home />} />
      <Route element={<AuthGuard access="guest" />}>
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
      </Route>
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/verify-reset-otp" element={<VerifyResetOtp />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route element={<AuthGuard access="unverified" />}>
        <Route path="/verify-email" element={<VerifyEmail />} />
      </Route>
      <Route element={<AuthGuard access="verified" />}>
        <Route path="/dashboard" element={<Dashboard />} />
      </Route>
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
