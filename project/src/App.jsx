import { BrowserRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./auth/AuthProvider";
import { GuestOnly, RequireAuth } from "./auth/ProtectedRoutes";
import Home from "./components/pages/Home";
import Dashboard from "./components/pages/Dashboard/Dashboard";
import Aptitude from "./components/pages/Aptitude/Aptitude";
import Interview from "./components/pages/Interview/Interview";
import Technical from "./components/pages/Technical/Technical";
import Profile from "./components/pages/Profile/Profile";
import {
  AuthCallbackPage,
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from "./components/pages/Auth/Auth";

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route element={<GuestOnly />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route
              path="/auth/forgot-password"
              element={<ForgotPasswordPage />}
            />
          </Route>
          <Route
            path="/auth/reset-password"
            element={<ResetPasswordPage />}
          />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route element={<RequireAuth />}>
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/aptitude" element={<Aptitude />} />
            <Route path="/hr" element={<Interview />} />
            <Route path="/interview" element={<Interview />} />
            <Route path="/technical" element={<Technical />} />
          </Route>
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;

