import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "./Home.css";
export default function Home() {
  const [play, setPlay] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const raf = requestAnimationFrame(() => setPlay(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  const words = ["Make", "interviews", "simpler."];

  return (
    <div className={`mmu-page ${play ? "mmu-play" : ""}`}>
      <nav className="mmu-nav">
        <div className="mmu-nav-inner">
          <span
            className="mmu-logo"
            onClick={() => navigate("/")}

            style={{ cursor: "pointer" }}
          >
            Mock<span className="mmu-logo-accent">Me</span>Up
          </span>

          <div className="mmu-nav-links">
            <a href="#home" className="mmu-nav-link mmu-nav-link-active">
              Home
            </a>

            <a href="#about" className="mmu-nav-link">
              About
            </a>
          </div>
          <button
            className="mmu-cta-small"
            onClick={() => navigate("/signup")}
          >
            Get Started
          </button>
        </div>
      </nav>

      <main className="mmu-hero">
        <div className="mmu-stage">

          <div className="mmu-robot-wrap">
            <svg
              className="mmu-robot"
              viewBox="0 0 220 260"
              xmlns="http://www.w3.org/2000/svg"
            >
              <defs>
                <linearGradient id="bodyGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#f6a6d0" />
                  <stop offset="55%" stopColor="#c084f5" />
                  <stop offset="100%" stopColor="#6f8bf5" />
                </linearGradient>

                <linearGradient id="screenGrad" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#2a1a52" />
                  <stop offset="100%" stopColor="#3d2170" />
                </linearGradient>

                <radialGradient id="glow" cx="50%" cy="50%" r="50%">
                  <stop
                    offset="0%"
                    stopColor="#ffe1f2"
                    stopOpacity="1"
                  />
                  <stop
                    offset="100%"
                    stopColor="#ff6fb0"
                    stopOpacity="0"
                  />
                </radialGradient>
              </defs>
              <line
                x1="110"
                y1="34"
                x2="110"
                y2="10"
                stroke="url(#bodyGrad)"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <circle
                className="mmu-antenna-tip"
                cx="110"
                cy="8"
                r="7"
                fill="#ff8fc7"
              />
              <rect
                x="60"
                y="34"
                width="100"
                height="76"
                rx="26"
                fill="url(#bodyGrad)"
              />
              <rect
                x="76"
                y="52"
                width="68"
                height="42"
                rx="14"
                fill="url(#screenGrad)"
              />
              <circle
                className="mmu-eye"
                cx="98"
                cy="73"
                r="6"
                fill="#8fd8ff"
              />
              <circle
                className="mmu-eye"
                cx="122"
                cy="73"
                r="6"
                fill="#ff8fc7"
              />
              <rect
                x="48"
                y="118"
                width="124"
                height="92"
                rx="28"
                fill="url(#bodyGrad)"
              />
              <rect
                x="70"
                y="140"
                width="80"
                height="48"
                rx="16"
                fill="rgba(255,255,255,0.18)"
              />
              <circle cx="90" cy="164" r="7" fill="#ffe1f2" />
              <circle
                cx="114"
                cy="164"
                r="7"
                fill="rgba(255,255,255,0.65)"
              />
              <circle
                cx="138"
                cy="164"
                r="7"
                fill="rgba(255,255,255,0.65)"
              />

              <rect
                x="66"
                y="210"
                width="26"
                height="34"
                rx="10"
                fill="url(#bodyGrad)"
              />
              <rect
                x="128"
                y="210"
                width="26"
                height="34"
                rx="10"
                fill="url(#bodyGrad)"
              />

              <g
                className="mmu-wave-arm"
                style={{ transformOrigin: "50px 140px" }}
              >
                <rect
                  x="20"
                  y="140"
                  width="30"
                  height="16"
                  rx="8"
                  fill="url(#bodyGrad)"
                />
              </g>
              <g
                className="mmu-arm"
                style={{ transformOrigin: "170px 140px" }}
              >
                <rect
                  x="170"
                  y="132"
                  width="34"
                  height="16"
                  rx="8"
                  fill="url(#bodyGrad)"
                />
                <circle
                  className="mmu-hand-glow"
                  cx="204"
                  cy="140"
                  r="16"
                  fill="url(#glow)"
                />
              </g>
            </svg>

            <div className="mmu-spark" />
          </div>
          <div className="mmu-copy">
            <h1 className="mmu-headline">
              {words.map((word, i) => (
                <span
                  key={word}
                  className="mmu-word"
                  style={{ "--i": i }}
                >
                  {word}
                </span>
              ))}
            </h1>

            <p className="mmu-subhead">
              MockMeUp is your AI interview companion — practice real
              questions, get instant feedback, and walk in ready.
            </p>

            <div className="mmu-actions">
              <button
                className="mmu-cta-primary"
                onClick={() => navigate("/signup")}
              >
                Start Practicing
              </button>
            </div>
          </div>
        </div>
      </main>

      <section className="mmu-about" id="about">
        <div className="mmu-about-inner">
          <div className="mmu-about-heading">
            <p className="mmu-about-eyebrow">MEET YOUR PRACTICE PARTNER</p>
            <h2>
              Preparation that turns
              <span> nerves into progress.</span>
            </h2>
            <p className="mmu-about-intro">
              MockMeUp is an AI-powered interview practice companion that helps
              you build confidence one answer at a time. Explore aptitude and
              technical practice, work through interview-style questions, and
              use feedback to decide what to improve next.
            </p>
          </div>

          <div className="mmu-about-cards">
            <article className="mmu-about-card">
              <span className="mmu-about-number">01</span>
              <h3>Practice with purpose</h3>
              <p>
                Work through topic-based aptitude questions or prepare for
                technical interviews with multiple-choice and spoken-response
                practice.
              </p>
            </article>
            <article className="mmu-about-card">
              <span className="mmu-about-number">02</span>
              <h3>Make feedback useful</h3>
              <p>
                Use optional hints, timed responses, and AI-generated feedback
                to spot strengths and choose which topics to revisit.
              </p>
            </article>
            <article className="mmu-about-card">
              <span className="mmu-about-number">03</span>
              <h3>Stay in control</h3>
              <p>
                Camera-based expression estimates are optional and processed
                locally. Progress summaries are saved only if you opt in.
              </p>
            </article>
          </div>

          <div className="mmu-about-footer">
            <p>
              Think of MockMeUp as a practice partner—not a promise of how
              every interviewer will score you. AI-generated questions and
              feedback can be imperfect, so use them as a guide for your next
              practice session.
            </p>
            <button
              className="mmu-cta-primary"
              onClick={() => navigate("/signup")}
            >
              Start your practice
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}