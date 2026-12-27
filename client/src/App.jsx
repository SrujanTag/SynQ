import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./components/Toast";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";

const Room = lazy(() => import("./pages/Room"));

function ProtectedDashboard() {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen bg-[#14161A] flex items-center justify-center text-sm text-[#8F96A3]">
        Loading SynQ...
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <Dashboard />;
}

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense
            fallback={
              <div className="min-h-screen bg-[#14161A] flex items-center justify-center text-sm text-[#8F96A3]">
                Loading workspace...
              </div>
            }
          >
            <Routes>
              <Route path="/login" element={<Login />} />
              <Route path="/" element={<ProtectedDashboard />} />
              <Route path="/room/:roomId" element={<Room />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
