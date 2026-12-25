import { useSelector } from 'react-redux';
import { Navigate } from 'react-router-dom';
import { dashboardPath } from '../config/navigation.js';
import { selectIsAdmin } from '../features/auth/authSelector.js';
import DashboardLayout from './DashboardLayout.jsx';

export default function AdminLayout() {
  const isAdmin = useSelector(selectIsAdmin);
  return isAdmin ? <DashboardLayout /> : <Navigate to={dashboardPath} replace />;
}
