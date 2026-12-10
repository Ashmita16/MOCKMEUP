import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../../auth/useAuth";
import { profileService } from "../../../services/profileService";
import AuthenticatedPageHeader from "../../AuthenticatedPageHeader";
import "./Profile.css";

const MODES = [
  { key: "aptitude", label: "Aptitude", color: "#5b7cfa" },
  { key: "technical", label: "Technical", color: "#8b5cf6" },
  { key: "hr", label: "HR", color: "#16a085" },
];

function formatDate(value) {
  if (!value) return "Not yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Not yet"
    : date.toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
}

function formatDuration(seconds = 0) {
  const minutes = Math.max(0, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes ? `${hours} hr ${remainingMinutes} min` : `${hours} hr`;
}

function getInitials(profile) {
  return `${profile?.firstName?.[0] || ""}${profile?.lastName?.[0] || ""}`.toUpperCase() || "?";
}

function StatCard({ label, value, detail }) {
  return (
    <article className="profile-stat-card">
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}

function ScoreTrendChart({ scoreHistory }) {
  const width = 660;
  const height = 240;
  const inset = { top: 16, right: 18, bottom: 30, left: 36 };
  const plotWidth = width - inset.left - inset.right;
  const plotHeight = height - inset.top - inset.bottom;
  const series = MODES.map((mode) => ({
    ...mode,
    values: scoreHistory?.[mode.key] || [],
  })).filter((mode) => mode.values.length);

  if (!series.length) {
    return (
      <div className="profile-empty-chart">
        Complete a practice session to see your scores here.
      </div>
    );
  }

  return (
    <div className="profile-chart-scroll">
      <svg
        className="profile-score-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Practice score trends from zero to one hundred percent"
      >
        <title>Practice score trends</title>
        {[0, 50, 100].map((score) => {
          const y = inset.top + (1 - score / 100) * plotHeight;
          return (
            <g key={score}>
              <line
                x1={inset.left}
                x2={width - inset.right}
                y1={y}
                y2={y}
                className="profile-chart-grid"
              />
              <text x={inset.left - 8} y={y + 4} textAnchor="end">
                {score}
              </text>
            </g>
          );
        })}
        <text x={inset.left} y={height - 5}>Earlier</text>
        <text x={width - inset.right} y={height - 5} textAnchor="end">Recent</text>
        {series.map((mode) => {
          const points = mode.values.map((entry, index) => {
            const x =
              inset.left +
              (mode.values.length === 1
                ? plotWidth / 2
                : (index / (mode.values.length - 1)) * plotWidth);
            const score = Math.max(0, Math.min(100, entry.score));
            const y = inset.top + (1 - score / 100) * plotHeight;
            return { x, y, score, entry };
          });
          return (
            <g key={mode.key}>
              <polyline
                points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
                fill="none"
                stroke={mode.color}
                strokeWidth="3"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
              {points.map(({ x, y, score, entry }, index) => (
                <circle key={`${entry.date}-${index}`} cx={x} cy={y} r="4" fill={mode.color}>
                  <title>{`${mode.label}: ${score}% on ${formatDate(entry.date)}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function DeliveryMetric({ label, unit, history }) {
  const values = (history || [])
    .map((entry) => entry.value)
    .filter((value) => typeof value === "number");
  if (!values.length) {
    return (
      <div className="profile-delivery-metric">
        <span>{label}</span>
        <strong>Not available yet</strong>
      </div>
    );
  }
  const first = values[0];
  const latest = values[values.length - 1];
  const difference = latest - first;
  const change = difference === 0 ? "no change" : `${difference > 0 ? "+" : ""}${difference}`;
  return (
    <div className="profile-delivery-metric">
      <span>{label}</span>
      <strong>{latest} {unit}</strong>
      <small>
        {values.length > 1
          ? `Earlier ${first} ${unit} · change ${change} ${unit}`
          : "One measurement recorded"}
      </small>
    </div>
  );
}

export default function Profile() {
  const navigate = useNavigate();
  const {
    user,
    updateProfile,
    uploadProfilePhoto,
    deleteProfilePhoto,
    changePassword,
    deleteAccount,
  } = useAuth();
  const [dashboard, setDashboard] = useState(null);
  const [draft, setDraft] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [passwordDraft, setPasswordDraft] = useState({
    current: "",
    next: "",
    confirm: "",
  });
  const [deleteDraft, setDeleteDraft] = useState({
    confirmation: "",
    password: "",
  });

  useEffect(() => {
    let active = true;
    profileService
      .getDashboard()
      .then((data) => {
        if (!active) return;
        setDashboard(data);
        setDraft(data.profile);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const scoreSummary = useMemo(
    () => dashboard?.progress?.scoreStats || {},
    [dashboard]
  );
  const progress = dashboard?.progress;
  const profile = dashboard?.profile;

  function setDraftField(field, value) {
    setDraft((current) => ({ ...current, [field]: value }));
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await updateProfile({
        firstName: draft.firstName,
        lastName: draft.lastName,
        bio: draft.bio,
        targetRole: draft.targetRole,
        experienceLevel: draft.experienceLevel,
      });
      setDashboard((current) => ({ ...current, profile: result.profile }));
      setDraft(result.profile);
      setNotice("Profile saved.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePhotoChange(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError("Choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > 512 * 1024) {
      setError("Profile photos must be 512 KB or smaller.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const result = await uploadProfilePhoto(file);
      setDashboard((current) => ({
        ...current,
        profile: { ...current.profile, photoUrl: result.photoUrl },
      }));
      setDraft((current) => ({ ...current, photoUrl: result.photoUrl }));
      setNotice("Profile photo updated.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemovePhoto() {
    setBusy(true);
    setError("");
    try {
      await deleteProfilePhoto();
      setDashboard((current) => ({
        ...current,
        profile: { ...current.profile, photoUrl: null },
      }));
      setDraft((current) => ({ ...current, photoUrl: null }));
      setNotice("Profile photo removed.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDownload() {
    setBusy(true);
    setError("");
    try {
      const blob = await profileService.downloadData();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "mockmeup-data.json";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 0);
      setNotice("Your data export has been downloaded.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordChange(event) {
    event.preventDefault();
    if (passwordDraft.next !== passwordDraft.confirm) {
      setError("The new passwords do not match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await changePassword(passwordDraft.current, passwordDraft.next);
      navigate("/login", {
        replace: true,
        state: { message: "Password changed. Sign in with your new password." },
      });
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  async function handleDeleteAccount(event) {
    event.preventDefault();
    if (deleteDraft.confirmation !== "DELETE") {
      setError('Type "DELETE" to confirm account deletion.');
      return;
    }
    setBusy(true);
    setError("");
    try {
      await deleteAccount(deleteDraft.password);
      navigate("/login", {
        replace: true,
        state: { message: "Your account and saved data have been deleted." },
      });
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  function practiceTopic(mode, topic) {
    if (mode === "aptitude") {
      navigate("/interview", { state: { category: "Aptitude", topic } });
    } else if (mode === "technical") {
      navigate("/technical", { state: { topic } });
    } else {
      navigate("/hr");
    }
  }

  if (loading) {
    return (
      <>
        <AuthenticatedPageHeader
          backLabel="Dashboard"
          onBack={() => navigate("/dashboard")}
        />
        <main className="profile-page">
          <p className="profile-loading">Loading your profile…</p>
        </main>
      </>
    );
  }
  if (!dashboard || !profile || !draft) {
    return (
      <>
        <AuthenticatedPageHeader
          backLabel="Dashboard"
          onBack={() => navigate("/dashboard")}
        />
        <main className="profile-page">
          <div className="profile-alert profile-alert-error" role="alert">
            {error || "Your profile could not be loaded."}
          </div>
        </main>
      </>
    );
  }

  const history = dashboard.sessions || [];
  const sessionsByMode = progress?.sessionsByMode || {};
  const lastSession = progress?.lastSession;
  const totalSessions = progress?.totalSessions || 0;
  const memberSince = formatDate(profile.memberSince);
  const initials = getInitials(profile);

  return (
    <>
      <AuthenticatedPageHeader
        backLabel="Dashboard"
        onBack={() => navigate("/dashboard")}
      />
      <main className="profile-page">
      <header className="profile-page-header">
        <div>
          <p className="profile-eyebrow">YOUR ACCOUNT</p>
          <h1>Profile & progress</h1>
          <p>Review your practice, track your progress, and manage your data.</p>
        </div>
      </header>

      {error && <div className="profile-alert profile-alert-error" role="alert">{error}</div>}
      {notice && <div className="profile-alert profile-alert-success" role="status">{notice}</div>}

      <section className="profile-card profile-identity-card">
        <div className="profile-identity">
          <div className="profile-photo-wrap">
            {profile.photoUrl ? (
              <img src={profile.photoUrl} alt={`${profile.firstName}'s profile`} className="profile-photo" />
            ) : (
              <div className="profile-photo profile-photo-initials" aria-label={`Initials ${initials}`}>
                {initials}
              </div>
            )}
          </div>
          <div>
            <h2>{profile.firstName} {profile.lastName}</h2>
            <p>{profile.email || user?.email}</p>
            <small>Member since {memberSince}</small>
          </div>
        </div>
        <div className="profile-photo-actions">
          <label className="profile-secondary-button profile-file-button">
            Change photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handlePhotoChange}
              disabled={busy}
            />
          </label>
          {profile.photoUrl && (
            <button className="profile-text-button" onClick={handleRemovePhoto} disabled={busy}>
              Remove
            </button>
          )}
        </div>
      </section>

      <section className="profile-section">
        <div className="profile-section-heading">
          <div>
            <h2>Progress overview</h2>
            <p>Your saved practice at a glance.</p>
          </div>
        </div>
        <div className="profile-stat-grid">
          <StatCard label="Sessions completed" value={totalSessions} detail={`${sessionsByMode.aptitude || 0} Aptitude · ${sessionsByMode.technical || 0} Technical · ${sessionsByMode.hr || 0} HR`} />
          <StatCard label="Practice streak" value={`${progress?.streakDays || 0} days`} detail="Consecutive days with a saved session" />
          <StatCard label="Time practicing" value={formatDuration(progress?.practiceSeconds)} detail="Across saved sessions" />
          <StatCard label="Last session" value={formatDate(lastSession?.completedAt)} detail={lastSession?.mode ? `Mode: ${lastSession.mode}` : "No sessions yet"} />
        </div>
        <div className="profile-continue-row">
          <div>
            <strong>{lastSession ? "Pick up where you left off" : "Ready for your first practice?"}</strong>
            <span>{lastSession ? `Last practiced ${formatDate(lastSession.completedAt)}.` : "Choose a practice mode to get started."}</span>
          </div>
          <button
            className="profile-primary-button"
            onClick={() =>             navigate(progress?.continuePath || "/dashboard")}
          >
            {lastSession ? "Continue practicing" : "Start practicing"}
          </button>
        </div>
      </section>

      <section className="profile-section">
        <div className="profile-section-heading">
          <div>
            <h2>Score trends</h2>
            <p>Scores from your saved Aptitude, Technical, and HR sessions.</p>
          </div>
        </div>
        <div className="profile-card profile-chart-card">
          <ScoreTrendChart scoreHistory={progress?.scoreHistory} />
          <div className="profile-chart-legend">
            {MODES.map((mode) => (
              <span key={mode.key}>
                <i style={{ backgroundColor: mode.color }} />{mode.label}
              </span>
            ))}
          </div>
        </div>
        <div className="profile-score-summary">
          {MODES.map((mode) => {
            const summary = scoreSummary[mode.key] || {};
            return (
              <article className="profile-card profile-mode-score" key={mode.key}>
                <h3>{mode.label}</h3>
                <div><span>Best</span><strong>{summary.best == null ? "—" : `${summary.best}%`}</strong></div>
                <div><span>Average</span><strong>{summary.average == null ? "—" : `${summary.average}%`}</strong></div>
                <div><span>Most recent</span><strong>{summary.recent == null ? "—" : `${summary.recent}%`}</strong></div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="profile-section">
        <div className="profile-section-heading">
          <div>
            <h2>Strengths and topics to revisit</h2>
            <p>Based on your saved topic scores. Select a topic to practice it.</p>
          </div>
        </div>
        <div className="profile-topic-grid">
          {["aptitude", "technical"].map((mode) => {
            const topics = progress?.topicPerformance?.[mode] || [];
            const best = [...topics].sort((a, b) => b.averageScore - a.averageScore).slice(0, 3);
            const revisit = [...topics].sort((a, b) => a.averageScore - b.averageScore).slice(0, 3);
            return (
              <article className="profile-card profile-topic-card" key={mode}>
                <h3>{mode === "aptitude" ? "Aptitude" : "Technical"}</h3>
                {!topics.length ? (
                  <p className="profile-muted">Save a session with topic scores to see your strongest areas here.</p>
                ) : (
                  <>
                    <h4>Strengths</h4>
                    <TopicList topics={best} mode={mode} onPractice={practiceTopic} />
                    <h4>Topics to revisit</h4>
                    <TopicList topics={revisit} mode={mode} onPractice={practiceTopic} />
                  </>
                )}
              </article>
            );
          })}
        </div>
      </section>

      <section className="profile-section">
        <div className="profile-section-heading">
          <div>
            <h2>Delivery metrics</h2>
            <p>Only numerical estimates are shown here; no emotion labels are stored or displayed.</p>
          </div>
        </div>
        <div className="profile-card profile-delivery-grid">
          <DeliveryMetric label="Speaking pace" unit="words/min" history={progress?.deliveryHistory?.speakingRateWpm} />
          <DeliveryMetric label="Filler words" unit="per min" history={progress?.deliveryHistory?.fillerRatePerMinute} />
          <DeliveryMetric label="Camera-facing estimate" unit="%" history={progress?.deliveryHistory?.cameraFacingPercent} />
        </div>
        <p className="profile-footnote">
          These values appear only when a session produces them. Audio and video are not stored.
        </p>
      </section>

      <section className="profile-section">
        <div className="profile-section-heading">
          <div>
            <h2>Session history</h2>
            <p>Open a session to review its saved score and feedback summary.</p>
          </div>
        </div>
        {!history.length ? (
          <div className="profile-card profile-empty-state">
            <p>No saved sessions yet. Turn on progress saving below before your next practice.</p>
          </div>
        ) : (
          <div className="profile-card profile-session-list">
            {history.map((session) => (
              <details className="profile-session" key={session.id}>
                <summary>
                  <span><strong>{session.mode}</strong><small>{formatDate(session.completedAt)} · {session.topic || "General practice"}</small></span>
                  <span className="profile-session-score">{session.scorePercent == null ? "Score unavailable" : `${session.scorePercent}%`}</span>
                </summary>
                <div className="profile-session-report">
                  <p>Duration: {formatDuration(session.durationSeconds)}</p>
                  {session.topicScores?.length > 0 && (
                    <ul>
                      {session.topicScores.map((item) => (
                        <li key={`${session.id}-${item.topic}`}>
                          {item.topic}: {item.scorePercent == null ? "Score unavailable" : `${item.scorePercent}%`}
                        </li>
                      ))}
                    </ul>
                  )}
                  {session.feedbackSummary && (
                    <p>
                      {Object.entries(session.feedbackSummary)
                        .filter(([, value]) => typeof value === "number")
                        .map(([key, value]) => `${key.replaceAll("_", " ")}: ${value}`)
                        .join(" · ")}
                    </p>
                  )}
                  {session.feedbackSummary?.evaluations?.map((evaluation, index) => (
                    <article
                      className="profile-evaluation-report"
                      key={`${session.id}-evaluation-${index}`}
                    >
                      <h4>
                        Question {index + 1} · {evaluation.topic} ·{" "}
                        {evaluation.correctness.replaceAll("_", " ")}
                      </h4>
                      <p>{evaluation.question}</p>
                      {evaluation.strengths?.length > 0 && (
                        <div>
                          <strong>What went well</strong>
                          <ul>
                            {evaluation.strengths.map((strength) => (
                              <li key={strength}>{strength}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {evaluation.areas_for_improvement?.length > 0 && (
                        <div>
                          <strong>Areas to improve</strong>
                          <ul>
                            {evaluation.areas_for_improvement.map((area) => (
                              <li key={area}>{area}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      <div>
                        <strong>Ideal answer</strong>
                        <p>{evaluation.ideal_answer}</p>
                      </div>
                    </article>
                  ))}
                </div>
              </details>
            ))}
          </div>
        )}
      </section>

      <section className="profile-section">
        <div className="profile-section-heading">
          <div>
            <h2>Personal details</h2>
            <p>Edit your name, bio, and practice goals.</p>
          </div>
        </div>
        <form className="profile-card profile-form" onSubmit={handleSaveProfile}>
          <div className="profile-form-grid">
            <label>
              First name
              <input required maxLength={80} value={draft.firstName || ""} onChange={(event) => setDraftField("firstName", event.target.value)} />
            </label>
            <label>
              Last name
              <input required maxLength={80} value={draft.lastName || ""} onChange={(event) => setDraftField("lastName", event.target.value)} />
            </label>
            <label className="profile-form-wide">
              Email
              <input value={profile.email || user?.email || ""} readOnly />
            </label>
            <label className="profile-form-wide">
              Short bio
              <textarea rows="3" maxLength={500} value={draft.bio || ""} onChange={(event) => setDraftField("bio", event.target.value)} placeholder="A little about you" />
            </label>
            <label>
              Target role
              <input maxLength={120} value={draft.targetRole || ""} onChange={(event) => setDraftField("targetRole", event.target.value)} placeholder="e.g. Data Analyst" />
            </label>
            <label>
              Experience level
              <select value={draft.experienceLevel || ""} onChange={(event) => setDraftField("experienceLevel", event.target.value)}>
                <option value="">Select a level</option>
                <option value="fresher">Fresher</option>
                <option value="1-2 years">1–2 years</option>
                <option value="3-5 years">3–5 years</option>
                <option value="5+ years">5+ years</option>
              </select>
            </label>
          </div>
          <button type="submit" className="profile-primary-button" disabled={busy}>Save profile</button>
        </form>
      </section>

      <section className="profile-section">
        <div className="profile-settings-grid">
          <form className="profile-card profile-form" onSubmit={handlePasswordChange}>
            <h3>Change password</h3>
            {profile.hasPassword ? (
              <>
                <label>Current password<input type="password" autoComplete="current-password" required value={passwordDraft.current} onChange={(event) => setPasswordDraft((current) => ({ ...current, current: event.target.value }))} /></label>
                <label>New password<input type="password" autoComplete="new-password" minLength="8" maxLength="128" required value={passwordDraft.next} onChange={(event) => setPasswordDraft((current) => ({ ...current, next: event.target.value }))} /></label>
                <label>Confirm new password<input type="password" autoComplete="new-password" minLength="8" maxLength="128" required value={passwordDraft.confirm} onChange={(event) => setPasswordDraft((current) => ({ ...current, confirm: event.target.value }))} /></label>
                <button className="profile-secondary-button" type="submit" disabled={busy}>Update password</button>
              </>
            ) : (
              <p className="profile-muted">This account does not use password sign-in.</p>
            )}
          </form>

          <div className="profile-card profile-form">
            <h3>Your data</h3>
            <p className="profile-muted">Download a copy of your profile and saved session summaries.</p>
            <button className="profile-secondary-button" type="button" onClick={handleDownload} disabled={busy}>Download my data</button>
            <form className="profile-delete-form" onSubmit={handleDeleteAccount}>
              <h4>Delete my data and account</h4>
              <p>This permanently deletes your account, profile photo, and saved session summaries.</p>
              {profile.hasPassword && (
                <label>Current password<input type="password" autoComplete="current-password" value={deleteDraft.password} onChange={(event) => setDeleteDraft((current) => ({ ...current, password: event.target.value }))} required /></label>
              )}
              <label>Type DELETE to confirm<input value={deleteDraft.confirmation} onChange={(event) => setDeleteDraft((current) => ({ ...current, confirmation: event.target.value }))} required /></label>
              <button className="profile-danger-button" type="submit" disabled={busy}>Delete account and data</button>
            </form>
          </div>
        </div>
      </section>
      </main>
    </>
  );
}

function TopicList({ topics, mode, onPractice }) {
  return (
    <ul className="profile-topic-list">
      {topics.map((topic) => (
        <li key={`${mode}-${topic.topic}`}>
          <span><strong>{topic.topic}</strong><small>{topic.averageScore}% average · {topic.attempts} session{topic.attempts === 1 ? "" : "s"}</small></span>
          <button type="button" onClick={() => onPractice(mode, topic.topic)}>Practice this topic</button>
        </li>
      ))}
    </ul>
  );
}
