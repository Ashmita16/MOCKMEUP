const PROFILE_API = "/api/profile";

async function request(path, { method = "GET", body, rawBody } = {}) {
  let response;
  try {
    response = await fetch(`${PROFILE_API}${path}`, {
      method,
      credentials: "same-origin",
      headers: rawBody
        ? { "Content-Type": rawBody.type }
        : body
          ? { "Content-Type": "application/json" }
          : undefined,
      body: rawBody || (body ? JSON.stringify(body) : undefined),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Could not reach the profile service. Try again.");
    }
    throw error;
  }

  const responseText = await response.text();
  let payload;
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error(
      `The profile service returned an invalid response (HTTP ${response.status}).`
    );
  }
  if (!response.ok) {
    const detail = Array.isArray(payload.detail)
      ? payload.detail
          .map((issue) => {
            const location = Array.isArray(issue.loc)
              ? issue.loc.filter((part) => part !== "body").join(".")
              : "";
            return location ? `${location}: ${issue.msg}` : issue.msg;
          })
          .filter(Boolean)
          .join("; ")
      : payload.detail;
    const error = new Error(
      (typeof detail === "string" && detail) ||
        `The profile request failed (HTTP ${response.status}).`
    );
    error.status = response.status;
    throw error;
  }
  return payload;
}

export const profileService = {
  getDashboard() {
    return request("");
  },
  updateProfile(profile) {
    return request("", {
      method: "PATCH",
      body: {
        first_name: profile.firstName,
        last_name: profile.lastName,
        bio: profile.bio || "",
        target_role: profile.targetRole || "",
        experience_level: profile.experienceLevel || null,
      },
    });
  },
  saveSession(session) {
    return request("/sessions", { method: "POST", body: session });
  },
  uploadPhoto(file) {
    return request("/photo", { method: "PUT", rawBody: file });
  },
  deletePhoto() {
    return request("/photo", { method: "DELETE" });
  },
  async downloadData() {
    const response = await fetch(`${PROFILE_API}/export`, {
      credentials: "same-origin",
    });
    if (!response.ok) {
      const payload = await response.json();
      throw new Error(payload.detail || `Data export failed (HTTP ${response.status}).`);
    }
    return response.blob();
  },
  deleteAccount(currentPassword) {
    return request("/account", {
      method: "DELETE",
      body: {
        confirmation: "DELETE",
        current_password: currentPassword || null,
      },
    });
  },
};
