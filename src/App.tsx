import { BrowserRouter, Route, Routes, Navigate } from "react-router-dom";
import React from 'react';
import { AuthProvider, useAuth } from "./context/AuthContext";
import { DialogProvider } from "./context/DialogContext";
import { MainLayout } from "./components/MainLayout";
import Login from "./pages/Login";
import Register from "./pages/Register";
import ForgotPassword from "./pages/ForgotPassword";
import Dashboard from "./pages/Dashboard";
import Setup from "./pages/Setup";
import NewWish from "./pages/NewWish";
import WishDetails from "./pages/WishDetails";
import Statistics from "./pages/Statistics";
import Memories from "./pages/Memories";
import Secrets from "./pages/Secrets";
import Settings from "./pages/Settings";

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { token, loading } = useAuth();
  if (loading) return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function ProfileCheckRoute({ children }: { children: React.ReactNode }) {
  const { appUser, loading } = useAuth();
  if (loading) return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  if (!appUser || !appUser.partnerId) return <Navigate to="/setup" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <AuthProvider>
      <DialogProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route 
            path="/setup" 
            element={
              <ProtectedRoute>
                <Setup />
              </ProtectedRoute>
            } 
          />
          <Route 
            path="/" 
            element={
              <ProtectedRoute>
                <ProfileCheckRoute>
                  <MainLayout />
                </ProfileCheckRoute>
              </ProtectedRoute>
            }
          >
            <Route index element={<Dashboard />} />
            <Route path="wishes/new" element={<NewWish />} />
            <Route path="wishes/:id" element={<WishDetails />} />
            <Route path="statistics" element={<Statistics />} />
            <Route path="secrets" element={<Secrets />} />
            <Route path="memories" element={<Memories />} />
            <Route path="settings" element={<Settings />} />
          </Route>
        </Routes>
      </BrowserRouter>
      </DialogProvider>
    </AuthProvider>
  );
}
