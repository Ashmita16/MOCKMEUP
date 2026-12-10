import React, { useState } from "react";
import { GoogleLogin } from "@react-oauth/google";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../../../auth/useAuth";
import "./Auth.css";

const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim();

function getDestination(location) {
  const destination = location.state?.from?.pathname;
  return destination?.startsWith("/") && !destination.startsWith("//")
    ? destination
    : "/dashboard";
}

function AuthCard({ eyebrow, title, children, backLink }) {
  return (
    <main className="auth-page">
      <section className="auth-card">
        <Link className="auth-logo" to="/">
          Mock<span>Me</span>Up
        </Link>
        {backLink && (
          <Link className="auth-back-link" to="/">
            {backLink}
          </Link>
        )}
        <p className="auth-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {children}
      </section>
    </main>
  );
}

function AuthError({ children }) {
  if (!children) {
    return null;
  }
  return (
    <p className="auth-message auth-message-error" role="alert">
      {children}
    </p>
  );
}

function AuthSuccess({ children }) {
  if (!children) {
    return null;
  }
  return (
    <p className="auth-message auth-message-success" role="status">
      {children}
    </p>
  );
}

function ConfigurationNotice({ message }) {
  return (
    <AuthError>
      {message ||
        "Set JWT_SECRET_KEY in the backend environment, then restart the app."}
    </AuthError>
  );
}

function GoogleSignIn({ disabled, onSuccess, onError }) {
  if (!googleClientId) {
    return (
      <>
        <button className="auth-secondary-button" disabled type="button">
          Continue with Google
        </button>
        <AuthError>Google sign-in is not configured.</AuthError>
      </>
    );
  }
  if (disabled) {
    return (
      <button className="auth-secondary-button" disabled type="button">
        Continue with Google
      </button>
    );
  }

  return (
    <div className="auth-google-button">
      <GoogleLogin
        onError={onError}
        onSuccess={onSuccess}
        shape="rectangular"
        size="large"
        text="continue_with"
        theme="outline"
      />
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    isConfigured,
    authError,
    signIn,
    signInWithGoogle,
    resendVerification,
  } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(location.state?.message ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [canResendVerification, setCanResendVerification] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setIsSubmitting(true);
    try {
      await signIn(email, password);
      navigate(getDestination(location), { replace: true });
    } catch (signInError) {
      setError(signInError.message || "Could not sign in. Please try again.");
      setCanResendVerification(signInError.status === 403);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResendVerification() {
    setError("");
    setSuccess("");
    setIsResending(true);
    try {
      const result = await resendVerification(email);
      setSuccess(result.message);
    } catch (resendError) {
      setError(resendError.message || "Could not resend the verification email.");
    } finally {
      setIsResending(false);
    }
  }

  async function handleGoogleSuccess(credentialResponse) {
    setError("");
    if (!credentialResponse.credential) {
      setError("Google did not return a valid sign-in credential.");
      return;
    }
    setIsSubmitting(true);
    try {
      await signInWithGoogle(credentialResponse.credential);
      navigate(getDestination(location), { replace: true });
    } catch (googleError) {
      setError(googleError.message || "Could not sign in with Google.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard eyebrow="WELCOME BACK" title="Sign in">
      {!isConfigured && <ConfigurationNotice message={authError} />}
      <AuthError>{error}</AuthError>
      <AuthSuccess>{success}</AuthSuccess>
      {canResendVerification && (
        <button
          className="auth-secondary-button"
          disabled={isResending || !email.trim()}
          onClick={handleResendVerification}
          type="button"
        >
          {isResending ? "Sending..." : "Resend verification email"}
        </button>
      )}
      <form className="auth-form" onSubmit={handleSubmit}>
        <label>
          Email
          <input
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label>
          Password
          <input
            autoComplete="current-password"
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        <div className="auth-form-links">
          <Link to="/auth/forgot-password">Forgot password?</Link>
        </div>
        <button
          className="auth-primary-button"
          disabled={isSubmitting || !isConfigured}
          type="submit"
        >
          {isSubmitting ? "Signing in..." : "Sign in"}
        </button>
      </form>
      <div className="auth-divider"><span>or</span></div>
      <GoogleSignIn
        disabled={isSubmitting || !isConfigured}
        onError={() => setError("Could not sign in with Google. Try again.")}
        onSuccess={handleGoogleSuccess}
      />
      <p className="auth-switch">
        New to MockMeUp? <Link to="/signup">Create an account</Link>
      </p>
    </AuthCard>
  );
}

export function SignupPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    isConfigured,
    authError,
    signUp,
    resendVerification,
    signInWithGoogle,
  } = useAuth();
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [canResendVerification, setCanResendVerification] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setCanResendVerification(false);
    setIsSubmitting(true);
    try {
      const result = await signUp(firstName, lastName, email, password);
      if (result.requiresEmailVerification) {
        setSuccess(result.message);
        setCanResendVerification(true);
      } else {
        navigate("/login", {
          replace: true,
          state: {
            message: result.message,
            from: location.state?.from,
          },
        });
      }
    } catch (signUpError) {
      setError(signUpError.message || "Could not create your account.");
      if (signUpError.status === 409 || signUpError.status === 503) {
        setCanResendVerification(true);
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResendVerification() {
    setError("");
    setSuccess("");
    setIsResending(true);
    try {
      const result = await resendVerification(email);
      setSuccess(result.message);
    } catch (resendError) {
      setError(resendError.message || "Could not resend the verification email.");
    } finally {
      setIsResending(false);
    }
  }

  async function handleGoogleSuccess(credentialResponse) {
    setError("");
    if (!credentialResponse.credential) {
      setError("Google did not return a valid sign-in credential.");
      return;
    }
    setIsSubmitting(true);
    try {
      await signInWithGoogle(credentialResponse.credential);
      navigate(getDestination(location), { replace: true });
    } catch (googleError) {
      setError(googleError.message || "Could not sign in with Google.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard
      backLink="← Back to home"
      eyebrow="GET STARTED"
      title="Create your account"
    >
      {!isConfigured && <ConfigurationNotice message={authError} />}
      <AuthError>{error}</AuthError>
      <AuthSuccess>{success}</AuthSuccess>
      {canResendVerification && (
        <button
          className="auth-secondary-button"
          disabled={isResending || !email.trim()}
          onClick={handleResendVerification}
          type="button"
        >
          {isResending ? "Sending..." : "Resend verification email"}
        </button>
      )}
      <form className="auth-form" onSubmit={handleSubmit}>
        <div className="auth-name-row">
          <label>
            First name
            <input
              autoComplete="given-name"
              maxLength={80}
              onChange={(event) => setFirstName(event.target.value)}
              required
              value={firstName}
            />
          </label>
          <label>
            Last name
            <input
              autoComplete="family-name"
              maxLength={80}
              onChange={(event) => setLastName(event.target.value)}
              required
              value={lastName}
            />
          </label>
        </div>
        <label>
          Email
          <input
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label>
          Password
          <input
            autoComplete="new-password"
            minLength={8}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
          <span className="auth-field-hint">Use at least 8 characters.</span>
        </label>
        <button
          className="auth-primary-button"
          disabled={isSubmitting || !isConfigured}
          type="submit"
        >
          {isSubmitting ? "Creating account..." : "Create account"}
        </button>
      </form>
      <div className="auth-divider"><span>or</span></div>
      <GoogleSignIn
        disabled={isSubmitting || !isConfigured}
        onError={() => setError("Could not sign in with Google. Try again.")}
        onSuccess={handleGoogleSuccess}
      />
      <p className="auth-switch">
        Already have an account? <Link to="/login">Sign in</Link>
      </p>
    </AuthCard>
  );
}

export function ForgotPasswordPage() {
  const { isConfigured, authError, requestPasswordReset } = useAuth();
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setIsSubmitting(true);
    try {
      const result = await requestPasswordReset(email);
      setSuccess(result.message);
    } catch (resetError) {
      setError(resetError.message || "Could not request a password reset.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard eyebrow="ACCOUNT RECOVERY" title="Reset your password">
      {!isConfigured && <ConfigurationNotice message={authError} />}
      <p className="auth-description">
        Enter your account email and we’ll send a reset link.
      </p>
      <AuthError>{error}</AuthError>
      <AuthSuccess>{success}</AuthSuccess>
      <form className="auth-form" onSubmit={handleSubmit}>
        <label>
          Email
          <input
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <button
          className="auth-primary-button"
          disabled={isSubmitting || !isConfigured}
          type="submit"
        >
          {isSubmitting ? "Sending..." : "Send reset link"}
        </button>
      </form>
      <p className="auth-switch">
        <Link to="/login">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isConfigured, authError, resetPassword } = useAuth();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const token = searchParams.get("token") || "";

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setSuccess("");
    setIsSubmitting(true);
    try {
      await resetPassword(token, password);
      setSuccess("Your password has been updated. You can now sign in.");
      window.setTimeout(() => navigate("/login", { replace: true }), 1200);
    } catch (resetError) {
      setError(resetError.message || "Could not update your password.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthCard eyebrow="ACCOUNT RECOVERY" title="Choose a new password">
      {!isConfigured && <ConfigurationNotice message={authError} />}
      {!token && (
        <AuthError>
          This reset link is invalid or missing. Request a new one.
        </AuthError>
      )}
      <AuthError>{error}</AuthError>
      <AuthSuccess>{success}</AuthSuccess>
      <form className="auth-form" onSubmit={handleSubmit}>
        <label>
          New password
          <input
            autoComplete="new-password"
            minLength={8}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
          <span className="auth-field-hint">Use at least 8 characters.</span>
        </label>
        <button
          className="auth-primary-button"
          disabled={isSubmitting || !isConfigured || !token}
          type="submit"
        >
          {isSubmitting ? "Updating..." : "Update password"}
        </button>
      </form>
      <p className="auth-switch">
        <Link to="/login">Back to sign in</Link>
      </p>
    </AuthCard>
  );
}

export function AuthCallbackPage() {
  return (
    <AuthCard eyebrow="ACCOUNT VERIFIED" title="Your email is verified">
      <p className="auth-description">
        Your account is ready. Sign in to start practising.
      </p>
      <p className="auth-switch">
        <Link to="/login">Continue to sign in</Link>
      </p>
    </AuthCard>
  );
}
