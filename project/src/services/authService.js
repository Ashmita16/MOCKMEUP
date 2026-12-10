const AUTH_API = "/api/auth";

async function request(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(`${AUTH_API}${path}`, {
      method,
      credentials: "same-origin",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(
        "Could not reach the authentication server. Start the app with `npm run dev`, then try again."
      );
    }
    throw error;
  }

  const responseText = await response.text();
  let payload;
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error(
      `The authentication server returned an invalid response (HTTP ${response.status}).`
    );
  }
  if (!response.ok) {
    if (response.status === 502) {
      throw new Error(
        "Vite cannot reach the authentication backend at 127.0.0.1:8000. Start the app with `npm run dev` and check the Python terminal."
      );
    }
    const error = new Error(
      (typeof payload.detail === "string" && payload.detail) ||
        `The authentication request failed (HTTP ${response.status}).`
    );
    error.status = response.status;
    throw error;
  }
  return payload;
}

export const authService = {
  getStatus() {
    return request("/status");
  },
  signUp(firstName, lastName, email, password) {
    return request("/signup", {
      method: "POST",
      body: {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
        email,
        password,
      },
    });
  },
  updateProfile(firstName, lastName) {
    return request("/me", {
      method: "PATCH",
      body: {
        first_name: firstName.trim(),
        last_name: lastName.trim(),
      },
    });
  },
  resendVerification(email) {
    return request("/verification/resend", {
      method: "POST",
      body: { email },
    });
  },
  signIn(email, password) {
    return request("/login", {
      method: "POST",
      body: { email, password },
    });
  },
  signInWithGoogle(credential) {
    return request("/google", {
      method: "POST",
      body: { credential },
    });
  },
  refreshSession() {
    return request("/refresh", { method: "POST" });
  },
  signOut() {
    return request("/logout", { method: "POST" });
  },
  requestPasswordReset(email) {
    return request("/forgot-password", {
      method: "POST",
      body: { email },
    });
  },
  resetPassword(token, password) {
    return request("/reset-password", {
      method: "POST",
      body: { token, password },
    });
  },
  changePassword(currentPassword, newPassword) {
    return request("/change-password", {
      method: "POST",
      body: { current_password: currentPassword, new_password: newPassword },
    });
  },
};
