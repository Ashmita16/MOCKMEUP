import React, { useEffect, useRef, useState } from "react";
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { useAuth } from "./useAuth";

function AuthLoading() {
  return (
    <main className="auth-state-page" role="status">
      Checking your sign-in session...
    </main>
  );
}

function AuthConfigurationMessage({ message }) {
  return (
    <main className="auth-state-page" role="alert">
      <h1>Authentication is not configured</h1>
      <p>
        {message ||
          "Set JWT_SECRET_KEY in the backend environment, then restart the app."}
      </p>
    </main>
  );
}

function AuthenticatedLayout() {
  const { user, signOut } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const accountMenuRef = useRef(null);
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(" ");
  const initials =
    [user?.firstName, user?.lastName]
      .filter(Boolean)
      .map((name) => name[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() ||
    user?.email?.[0]?.toUpperCase() ||
    "U";

  useEffect(() => {
    function closeOnOutsideClick(event) {
      if (!accountMenuRef.current?.contains(event.target)) {
        setIsMenuOpen(false);
      }
    }

    function closeOnEscape(event) {
      if (event.key === "Escape") {
        setIsMenuOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, []);

  async function handleSignOut() {
    setError("");
    setIsMenuOpen(false);
    setIsSigningOut(true);
    try {
      await signOut();
      navigate("/login", { replace: true });
    } catch {
      setError("Could not sign out. Please try again.");
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <>
      <div className="auth-session-bar" ref={accountMenuRef}>
        <button
          aria-expanded={isMenuOpen}
          aria-haspopup="menu"
          aria-label={`Account menu (${initials})`}
          className="auth-session-avatar"
          onClick={() => setIsMenuOpen((open) => !open)}
          title={fullName || user?.email}
          type="button"
        >
          {user?.photoUrl ? (
            <img src={user.photoUrl} alt="" />
          ) : (
            initials
          )}
        </button>
        {isMenuOpen && (
          <div className="auth-account-menu" role="menu">
            <div className="auth-account-details">
              <strong>{fullName || "Your account"}</strong>
              <span>{user?.email}</span>
            </div>
            <Link
              onClick={() => setIsMenuOpen(false)}
              role="menuitem"
              to="/profile"
            >
              Profile
            </Link>
            <button
              disabled={isSigningOut}
              onClick={handleSignOut}
              role="menuitem"
              type="button"
            >
              {isSigningOut ? "Signing out..." : "Sign out"}
            </button>
          </div>
        )}
        {error && (
          <span className="auth-session-error" role="alert">
            {error}
          </span>
        )}
      </div>
      <Outlet />
    </>
  );
}

export function RequireAuth() {
  const { user, isLoading, isConfigured, authError } = useAuth();
  const location = useLocation();

  if (!isConfigured) {
    return <AuthConfigurationMessage message={authError} />;
  }
  if (isLoading) {
    return <AuthLoading />;
  }
  if (authError && !user) {
    return (
      <main className="auth-state-page" role="alert">
        <h1>Could not verify your session</h1>
        <p>{authError}</p>
      </main>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <AuthenticatedLayout />;
}

export function GuestOnly() {
  const { user, isLoading, isConfigured } = useAuth();

  if (isLoading) {
    return <AuthLoading />;
  }
  if (isConfigured && user) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
