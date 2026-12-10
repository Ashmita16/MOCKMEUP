import React, { useEffect, useMemo, useState } from "react";
import { AuthContext } from "./AuthContext";
import { authService } from "../services/authService";
import { profileService } from "../services/profileService";

const SESSION_REFRESH_INTERVAL_MS = 10 * 60 * 1000;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isConfigured, setIsConfigured] = useState(false);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    let isMounted = true;
    let refreshTimer;

    async function refreshSession() {
      try {
        const result = await authService.refreshSession();
        if (isMounted) {
          setUser(result.user);
          setAuthError("");
        }
      } catch (error) {
        if (isMounted && error.status === 401) {
          setUser(null);
          setAuthError("");
        } else if (isMounted) {
          setAuthError(error.message);
        }
      } finally {
        if (isMounted) {
          setIsLoading(false);
        }
      }
    }

    async function initializeAuth() {
      try {
        const status = await authService.getStatus();
        if (!isMounted) {
          return;
        }
        setIsConfigured(status.configured);
        if (!status.configured) {
          setAuthError(
            "Configure JWT_SECRET_KEY in the backend environment."
          );
          setIsLoading(false);
          return;
        }

        await refreshSession();
        refreshTimer = window.setInterval(
          refreshSession,
          SESSION_REFRESH_INTERVAL_MS
        );
      } catch (error) {
        if (isMounted) {
          setAuthError(error.message);
          setIsLoading(false);
        }
      }
    }

    initializeAuth();
    return () => {
      isMounted = false;
      if (refreshTimer) {
        window.clearInterval(refreshTimer);
      }
    };
  }, []);

  const value = useMemo(
    () => ({
      user,
      isLoading,
      isConfigured,
      authError,
      async signUp(firstName, lastName, email, password) {
        return authService.signUp(
          firstName,
          lastName,
          email.trim(),
          password
        );
      },
      async updateProfile(profile) {
        const result = await profileService.updateProfile(profile);
        setUser(result.profile);
        setAuthError("");
        return result;
      },
      async uploadProfilePhoto(file) {
        const result = await profileService.uploadPhoto(file);
        setUser((currentUser) => ({
          ...currentUser,
          ...result.user,
          photoUrl: result.photoUrl,
        }));
        return result;
      },
      async deleteProfilePhoto() {
        const result = await profileService.deletePhoto();
        setUser((currentUser) => ({
          ...currentUser,
          ...result.user,
          photoUrl: null,
        }));
        return result;
      },
      savePracticeSession(session) {
        return profileService.saveSession(session);
      },
      async changePassword(currentPassword, newPassword) {
        const result = await authService.changePassword(
          currentPassword,
          newPassword
        );
        setUser(null);
        setAuthError("");
        return result;
      },
      async deleteAccount(currentPassword) {
        const result = await profileService.deleteAccount(currentPassword);
        setUser(null);
        setAuthError("");
        return result;
      },
      resendVerification(email) {
        return authService.resendVerification(email.trim());
      },
      async signIn(email, password) {
        const result = await authService.signIn(email.trim(), password);
        setUser(result.user);
        setAuthError("");
        return result;
      },
      async signInWithGoogle(credential) {
        const result = await authService.signInWithGoogle(credential);
        setUser(result.user);
        setAuthError("");
        return result;
      },
      async signOut() {
        await authService.signOut();
        setUser(null);
        setAuthError("");
      },
      requestPasswordReset(email) {
        return authService.requestPasswordReset(email.trim());
      },
      resetPassword(token, password) {
        return authService.resetPassword(token, password);
      },
    }),
    [authError, isConfigured, isLoading, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
