import { useNavigate } from "react-router-dom";
import "./AuthenticatedPageHeader.css";

export default function AuthenticatedPageHeader({
  backLabel,
  onBack,
  rightAction,
}) {
  const navigate = useNavigate();

  return (
    <header className="app-page-header">
      <button className="app-page-header-button" onClick={onBack} type="button">
        &larr; {backLabel}
      </button>
      <button
        aria-label="Go to dashboard"
        className="app-page-header-brand"
        onClick={() => navigate("/dashboard")}
        type="button"
      >
        Mock<span>Me</span>Up
      </button>
      <div className="app-page-header-action">{rightAction}</div>
    </header>
  );
}
