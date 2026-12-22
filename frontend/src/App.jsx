import { useEffect, lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import API from "./api";
import ProtectedRoute from "./components/ProtectedRoute";
import LoadingScreen from "./components/LoadingScreen";

const Login = lazy(() => import("./pages/Login"));
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const ResidentDashboard = lazy(() => import("./pages/ResidentDashboard"));
const GuardDashboard = lazy(() => import("./pages/GuardDashboard"));
const PhoneCameraStream = lazy(() => import("./pages/PhoneCameraStream"));

function HomeRedirect() {
  const token = localStorage.getItem("token");
  const user = JSON.parse(localStorage.getItem("user") || "null");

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
  useEffect(() => {
    // Initialize CSRF token on app load and persist in sessionStorage
    API.get("/api/csrf-token")
      .then((res) => {
        if (res.data?.csrf_token) {
          sessionStorage.setItem("csrf_token", res.data.csrf_token);
        }
      })
      .catch((err) => console.error("Failed to fetch CSRF token:", err));
  }, []);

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

