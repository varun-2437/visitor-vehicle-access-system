import { Navigate } from "react-router-dom";
import AnimatedPage from "./AnimatedPage";
import { getStoredToken, getStoredUser } from "../utils/authStorage";

export default function ProtectedRoute({ children, allowedRoles }) {
  const user = getStoredUser();
  const token = getStoredToken();

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }

  if (allowedRoles && !allowedRoles.includes(user.role)) {
    // Redirect to their correct dashboard
    const dashboardMap = {
      admin: "/admin",
      parent: "/parent",
      student: "/student",
      resident: "/parent",
      faculty: "/faculty",
      guard: "/guard",
      camera: "/phone-camera",
    };
    return <Navigate to={dashboardMap[user.role] || "/login"} replace />;
  }

  return <AnimatedPage>{children}</AnimatedPage>;
}
