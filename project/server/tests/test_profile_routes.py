from __future__ import annotations

import os
import unittest
import uuid
from unittest.mock import patch

from auth_routes import password_hasher, router as auth_router
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, func, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from database import Base, get_db
from models import EvaluationFeedbackReport, PracticeSession, User
from profile_routes import MAX_PROFILE_PHOTO_BYTES, router as profile_router


class ProfileRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.environment = patch.dict(
            os.environ,
            {
                "JWT_SECRET_KEY": "test-secret-key-with-at-least-32-characters",
                "APP_ENV": "development",
                "COOKIE_SECURE": "false",
                "AUTH_REQUIRE_EMAIL_VERIFICATION": "false",
            },
            clear=False,
        )
        self.environment.start()
        self.engine = create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        with Session(self.engine) as db:
            self.user = User(
                email="candidate@example.com",
                first_name="Taylor",
                last_name="Candidate",
                password_hash=password_hasher.hash("current-password"),
                email_verified=True,
            )
            db.add(self.user)
            db.commit()
            db.refresh(self.user)
            self.user_id = self.user.id

        app = FastAPI()
        app.include_router(auth_router)
        app.include_router(profile_router)

        def test_database():
            with Session(self.engine) as db:
                yield db

        app.dependency_overrides[get_db] = test_database
        self.client = TestClient(app)
        login = self.client.post(
            "/api/auth/login",
            json={
                "email": "candidate@example.com",
                "password": "current-password",
            },
        )
        self.assertEqual(login.status_code, 200, login.text)

    def tearDown(self) -> None:
        self.client.close()
        self.engine.dispose()
        self.environment.stop()

    def test_saves_sessions_and_returns_dashboard_aggregates(self) -> None:
        updated = self.client.patch(
            "/api/profile",
            json={
                "first_name": "Taylor",
                "last_name": "Candidate",
                "bio": "Practicing for analyst roles.",
                "target_role": "Data Analyst",
                "experience_level": "fresher",
            },
        )
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertTrue(updated.json()["profile"]["progressConsent"])

        session_id = str(uuid.uuid4())
        payload = {
            "client_session_id": session_id,
            "mode": "technical",
            "topic": "Technical MCQ",
            "duration_seconds": 900,
            "score_percent": 75,
            "topic_scores": [
                {"topic": "Python", "score_percent": 100},
                {"topic": "SQL", "score_percent": 50},
            ],
            "feedback_summary": {
                "correct": 3,
                "partially_correct": 0,
                "incorrect": 1,
                "unanswered": 0,
                "attempted": 4,
                "candidate_answer": "This private answer must not be stored.",
                "evaluations": [
                    {
                        "topic": "Python",
                        "question": "What is a Python list?",
                        "correctness": "partially_correct",
                        "strengths": ["Identifies an ordered collection."],
                        "areas_for_improvement": ["Mention mutability."],
                        "ideal_answer": "A mutable ordered collection.",
                        "rubric_scores": [
                            {
                                "criterion": "accuracy",
                                "score": 4,
                                "evidence": "The core definition is accurate.",
                            }
                        ],
                    }
                ],
            },
        }
        saved = self.client.post("/api/profile/sessions", json=payload)
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertFalse(saved.json()["duplicate"])
        self.assertEqual(saved.json()["session"]["topicScores"][0]["scorePercent"], 100)

        duplicate = self.client.post("/api/profile/sessions", json=payload)
        self.assertEqual(duplicate.status_code, 201, duplicate.text)
        self.assertTrue(duplicate.json()["duplicate"])

        dashboard = self.client.get("/api/profile")
        self.assertEqual(dashboard.status_code, 200, dashboard.text)
        progress = dashboard.json()["progress"]
        self.assertEqual(progress["totalSessions"], 1)
        self.assertEqual(progress["sessionsByMode"]["technical"], 1)
        self.assertEqual(progress["practiceSeconds"], 900)
        self.assertEqual(progress["scoreStats"]["technical"]["average"], 75)
        self.assertEqual(
            progress["topicPerformance"]["technical"][0]["topic"], "SQL"
        )
        self.assertEqual(len(dashboard.json()["sessions"]), 1)
        saved_report = dashboard.json()["sessions"][0]["feedbackSummary"]
        self.assertEqual(
            saved_report["evaluations"][0]["ideal_answer"],
            "A mutable ordered collection.",
        )
        self.assertEqual(
            saved_report["evaluations"][0]["rubric_scores"][0]["score"],
            4,
        )
        self.assertNotIn("candidate_answer", saved_report)

        exported = self.client.get("/api/profile/export")
        self.assertEqual(exported.status_code, 200)
        self.assertEqual(len(exported.json()["practiceSessions"]), 1)
        self.assertTrue(
            exported.json()["privacy"]["practiceProgressSavedAutomatically"]
        )

    def test_exports_reported_ai_feedback_without_candidate_answers(self) -> None:
        with Session(self.engine) as db:
            db.add(
                EvaluationFeedbackReport(
                    user_id=self.user_id,
                    mode="hr",
                    topic="Teamwork",
                    question="Tell me about a disagreement.",
                    reason="unfair",
                    evaluation={
                        "correctness": "partially_correct",
                        "rubric_scores": [
                            {"criterion": "relevance", "score": 4},
                            {"criterion": "specificity", "score": 3},
                            {"criterion": "structure", "score": 4},
                        ],
                    },
                )
            )
            db.commit()

        exported = self.client.get("/api/profile/export")

        self.assertEqual(exported.status_code, 200, exported.text)
        reports = exported.json()["aiFeedbackReports"]
        self.assertEqual(len(reports), 1)
        self.assertEqual(reports[0]["reason"], "unfair")
        self.assertFalse(exported.json()["privacy"]["candidateAnswersStoredWithFeedbackReports"])
        self.assertNotIn("candidate_answer", reports[0]["evaluation"])
        self.assertNotIn("strengths", reports[0]["evaluation"])
        self.assertFalse(exported.json()["privacy"]["rawAudioVideoStored"])

    def test_saves_session_without_manual_profile_opt_in(self) -> None:
        profile = self.client.get("/api/profile")
        self.assertEqual(profile.status_code, 200, profile.text)
        self.assertTrue(profile.json()["profile"]["progressConsent"])

        response = self.client.post(
            "/api/profile/sessions",
            json={
                "client_session_id": str(uuid.uuid4()),
                "mode": "aptitude",
                "topic": "General Aptitude",
                "duration_seconds": 120,
                "score_percent": 80,
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        with Session(self.engine) as db:
            self.assertEqual(
                db.scalar(select(func.count()).select_from(PracticeSession)), 1
            )

    def test_legacy_profile_patch_cannot_disable_automatic_saving(self) -> None:
        updated = self.client.patch(
            "/api/profile",
            json={
                "first_name": "Taylor",
                "last_name": "Candidate",
                "progress_consent": False,
            },
        )

        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertTrue(updated.json()["profile"]["progressConsent"])

    def test_saves_hr_delivery_metrics_automatically(self) -> None:
        saved = self.client.post(
            "/api/profile/sessions",
            json={
                "client_session_id": str(uuid.uuid4()),
                "mode": "hr",
                "topic": "HR Interview",
                "duration_seconds": 120,
                "score_percent": 75,
                "speaking_rate_wpm": 132,
                "filler_rate_per_minute": 1.5,
            },
        )
        self.assertEqual(saved.status_code, 201, saved.text)

        progress = self.client.get("/api/profile").json()["progress"]
        self.assertEqual(
            progress["deliveryHistory"]["speakingRateWpm"][0]["value"],
            132,
        )
        self.assertEqual(
            progress["deliveryHistory"]["fillerRatePerMinute"][0]["value"],
            1.5,
        )

    def test_validates_profile_photo_content_type_and_size(self) -> None:
        unsupported = self.client.put(
            "/api/profile/photo",
            content=b"not-an-image",
            headers={"content-type": "application/octet-stream"},
        )
        self.assertEqual(unsupported.status_code, 415)

        oversized = self.client.put(
            "/api/profile/photo",
            content=b"\x89PNG\r\n\x1a\n" + b"x" * MAX_PROFILE_PHOTO_BYTES,
            headers={"content-type": "image/png"},
        )
        self.assertEqual(oversized.status_code, 413)

        invalid_signature = self.client.put(
            "/api/profile/photo",
            content=b"not-a-png",
            headers={"content-type": "image/png"},
        )
        self.assertEqual(invalid_signature.status_code, 400)

    def test_change_password_revokes_refresh_session_and_requires_old_password(self) -> None:
        incorrect = self.client.post(
            "/api/auth/change-password",
            json={
                "current_password": "incorrect-password",
                "new_password": "new-password-value",
            },
        )
        self.assertEqual(incorrect.status_code, 401)

        changed = self.client.post(
            "/api/auth/change-password",
            json={
                "current_password": "current-password",
                "new_password": "new-password-value",
            },
        )
        self.assertEqual(changed.status_code, 200, changed.text)
        self.assertEqual(self.client.get("/api/profile").status_code, 401)

        old_login = self.client.post(
            "/api/auth/login",
            json={
                "email": "candidate@example.com",
                "password": "current-password",
            },
        )
        self.assertEqual(old_login.status_code, 401)
        new_login = self.client.post(
            "/api/auth/login",
            json={
                "email": "candidate@example.com",
                "password": "new-password-value",
            },
        )
        self.assertEqual(new_login.status_code, 200, new_login.text)

    def test_account_deletion_removes_saved_sessions(self) -> None:
        self.client.post(
            "/api/profile/sessions",
            json={
                "client_session_id": str(uuid.uuid4()),
                "mode": "hr",
                "topic": "HR Interview",
                "duration_seconds": 60,
            },
        )
        deleted = self.client.request(
            "DELETE",
            "/api/profile/account",
            json={
                "confirmation": "DELETE",
                "current_password": "current-password",
            },
        )
        self.assertEqual(deleted.status_code, 200, deleted.text)
        self.assertEqual(self.client.get("/api/profile").status_code, 401)
        with Session(self.engine) as db:
            self.assertIsNone(db.get(User, self.user_id))
            self.assertEqual(
                db.scalar(select(func.count()).select_from(PracticeSession)), 0
            )
