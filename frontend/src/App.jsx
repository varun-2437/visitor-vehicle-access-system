import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { getStoredToken, getStoredUser } from "./utils/authStorage";
import ProtectedRoute from "./components/ProtectedRoute";
import LoadingScreen from "./components/LoadingScreen";

const Login = lazy(() => import("./pages/Login"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const ResidentDashboard = lazy(() => import("./pages/ResidentDashboard"));
const GuardDashboard = lazy(() => import("./pages/GuardDashboard"));
const PhoneCameraStream = lazy(() => import("./pages/PhoneCameraStream"));

function HomeRedirect() {
  const token = getStoredToken();
  const user = getStoredUser();

  if (!token || !user) {
    return <Navigate to="/login" replace />;
  }

  const roleHomeMap = {
    admin: "/admin",
    parent: "/parent",
    student: "/student",
    resident: "/parent",
    faculty: "/faculty",
    guard: "/guard",
    camera: "/phone-camera",
  };

  const homePath = roleHomeMap[user.role] || "/login";
  return <Navigate to={homePath} replace />;
}

function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<LoadingScreen message="Loading page..." />}>
        <Routes>
          <Route path="/login" element={<Login />} />

          <Route path="/admin" element={
            <ProtectedRoute allowedRoles={["admin"]}>
              <AdminDashboard />
            </ProtectedRoute>
          } />

          <Route path="/parent" element={
            <ProtectedRoute allowedRoles={["parent", "resident"]}>
              <ResidentDashboard portalRole="parent" />
            </ProtectedRoute>
          } />

          <Route path="/student" element={
            <ProtectedRoute allowedRoles={["student"]}>
              <ResidentDashboard portalRole="student" />
            </ProtectedRoute>
          } />

          <Route path="/permanent-vehicle" element={
            <ProtectedRoute allowedRoles={["parent", "student", "resident", "faculty"]}>
              <ResidentDashboard initialTab="permanent" />
            </ProtectedRoute>
          } />

          <Route path="/resident" element={
            <ProtectedRoute allowedRoles={["parent", "resident"]}>
              <ResidentDashboard portalRole="parent" />
            </ProtectedRoute>
          } />

          <Route path="/faculty" element={
            <ProtectedRoute allowedRoles={["faculty"]}>
              <ResidentDashboard portalRole="faculty" />
            </ProtectedRoute>
          } />

          <Route path="/guard" element={
            <ProtectedRoute allowedRoles={["guard"]}>
              <GuardDashboard />
            </ProtectedRoute>
          } />

          <Route path="/phone-camera" element={<PhoneCameraStream />} />

          <Route path="/" element={<HomeRedirect />} />
          <Route path="*" element={<HomeRedirect />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;

