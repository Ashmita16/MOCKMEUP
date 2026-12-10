import React from "react";
import { useNavigate } from "react-router-dom";
import AuthenticatedPageHeader from "../../AuthenticatedPageHeader";
import "./Dashboard.css";

export default function Dashboard() {
  const navigate = useNavigate();

  const modes = [
    {
      id: "aptitude",
      label: "Aptitude",
      description: "Quant, logical reasoning & problem-solving rounds.",
      accent: "mode-aptitude",
      icon: <AptitudeIcon />,
    },
    {
      id: "technical",
      label: "Technical",
      description: "Core CS fundamentals, coding & role-specific rounds.",
      accent: "mode-technical",
      icon: <TechnicalIcon />,
    },
    {
      id: "hr",
      label: "HR",
      description: "Behavioural, situational & culture-fit questions.",
      accent: "mode-hr",
      icon: <HRIcon />,
    },
  ];
  {

  }
  return (
    <div className="db-page">
      <AuthenticatedPageHeader backLabel="Back" onBack={() => navigate("/")} />

      <main className="db-main">
        <div className="db-greeting">
          <h1>Welcome to MockMeUp</h1>
          <p>
            Select an interview category below and start practicing with our AI interviewer
          </p>
        </div>

        <div className="db-modes">
          {modes.map((mode) => (
  <button
    key={mode.id}
    className={`db-mode-card ${mode.accent}`}
    onClick={() => {
      if (mode.id === "aptitude") {
        navigate("/aptitude");
      } else if (mode.id === "technical") {
        navigate("/technical");
      } else if (mode.id === "hr") {
        navigate("/hr", {
          state: {
            category: "HR Interview",
            topic: "Behavioral and situational questions",
          },
        });
      }
    }}
  >
    <span className="db-mode-icon">{mode.icon}</span>

    <span className="db-mode-label">{mode.label}</span>

    <span className="db-mode-desc">{mode.description}</span>

    <span className="db-mode-cta">
      Start Round
      <ArrowIcon />
    </span>
  </button>
))}
        </div>
      </main>
    </div>
  );
}

function AptitudeIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 24 24" fill="none">
      <path
        d="M5 19h14M7 17V7h10v10"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function TechnicalIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 24 24" fill="none">
      <path
        d="M8 8L4 12L8 16M16 8L20 12L16 16"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function HRIcon() {
  return (
    <svg width="42" height="42" viewBox="0 0 24 24" fill="none">
      <circle
        cx="12"
        cy="8"
        r="3"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M5 20c0-4 3-6 7-6s7 2 7 6"
        stroke="currentColor"
        strokeWidth="2"
      />
    </svg>
  );
}

function ArrowIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
      <path
        d="M5 12h14M13 6l6 6-6 6"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}