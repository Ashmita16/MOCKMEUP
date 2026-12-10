from __future__ import annotations

import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from ai_routes import router
from auth import ACCESS_COOKIE_NAME, create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from database import Base, get_db
from models import EvaluationFeedbackReport, User


def _groq_response(content: str) -> httpx.Response:
    return httpx.Response(
        200,
        json={"choices": [{"message": {"content": content}}]},
    )


def _valid_evaluation(criteria: tuple[str, str, str] = (
    "accuracy",
    "completeness",
    "clarity",
)) -> dict[str, object]:
    return {
        "rubric_scores": [
            {"criterion": criteria[0], "score": 5, "evidence": "Directly supported."},
            {"criterion": criteria[1], "score": 4, "evidence": "Covers most points."},
            {"criterion": criteria[2], "score": 4, "evidence": "Easy to follow."},
        ],
        "strengths": ["Explains the central idea."],
        "areas_for_improvement": ["Add one useful detail."],
        "ideal_answer": "A concise example answer.",
    }


class AIRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.environment = patch.dict(
            os.environ,
            {
                "JWT_SECRET_KEY": "test-secret-key-with-at-least-32-characters",
                "GROQ_API_KEY": "test-groq-key",
                "GROQ_MODEL": "openai/gpt-oss-20b",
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
            user = User(
                email="candidate@example.com",
                first_name="Taylor",
                last_name="Candidate",
                email_verified=True,
            )
            db.add(user)
            db.commit()
            db.refresh(user)
            self.user_id = user.id
            self.access_token = create_access_token(user.id)

        app = FastAPI()
        app.include_router(router)

        def test_database():
            with Session(self.engine) as db:
                yield db

        app.dependency_overrides[get_db] = test_database
        self.client = TestClient(app)
        self.client.cookies.set(
            ACCESS_COOKIE_NAME,
            self.access_token,
            path="/api",
        )

    def tearDown(self) -> None:
        self.client.close()
        self.engine.dispose()
        self.environment.stop()

    @staticmethod
    def _groq_client(*responses: httpx.Response) -> AsyncMock:
        client = AsyncMock()
        client.__aenter__.return_value = client
        client.__aexit__.return_value = None
        client.post.side_effect = list(responses)
        return client

    def test_evaluation_uses_reference_points_and_returns_bounded_rubric(self) -> None:
        response_data = _valid_evaluation()
        groq_client = self._groq_client(
            _groq_response(json.dumps(response_data))
        )

        with patch("ai_routes.httpx.AsyncClient", return_value=groq_client):
            response = self.client.post(
                "/api/ai/evaluate",
                json={
                    "mode": "technical",
                    "topic": "SQL",
                    "question": "What does an index do?",
                    "answer": "It speeds up lookups.",
                    "reference_points": ["Speeds up selected reads", "Uses storage"],
                },
            )

        self.assertEqual(response.status_code, 200, response.text)
        payload = response.json()
        self.assertEqual(payload["correctness"], "correct")
        self.assertEqual(len(payload["rubricScores"]), 3)
        self.assertTrue(all(0 <= item["score"] <= 5 for item in payload["rubricScores"]))

        request = groq_client.post.await_args.kwargs
        self.assertEqual(request["headers"]["Authorization"], "Bearer test-groq-key")
        self.assertEqual(request["json"]["temperature"], 0.2)
        self.assertTrue(request["json"]["response_format"]["json_schema"]["strict"])
        self.assertIn("Speeds up selected reads", request["json"]["messages"][1]["content"])

    def test_invalid_rubric_is_retried_once(self) -> None:
        invalid = _valid_evaluation()
        invalid["rubric_scores"][0]["score"] = 6
        groq_client = self._groq_client(
            _groq_response(json.dumps(invalid)),
            _groq_response(json.dumps(_valid_evaluation())),
        )

        with patch("ai_routes.httpx.AsyncClient", return_value=groq_client):
            response = self.client.post(
                "/api/ai/evaluate",
                json={
                    "mode": "aptitude",
                    "topic": "Ratios",
                    "question": "Solve this ratio problem.",
                    "answer": "The ratio is 2:1.",
                },
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(groq_client.post.await_count, 2)

    def test_interview_questions_include_answer_reference_points(self) -> None:
        generated = {
            "questions": [
                {
                    "question": f"How would you solve scenario {index}?",
                    "reference_points": ["Explain the approach", "Check the result"],
                }
                for index in range(10)
            ]
        }
        groq_client = self._groq_client(
            _groq_response(json.dumps(generated))
        )

        with patch("ai_routes.httpx.AsyncClient", return_value=groq_client):
            response = self.client.post(
                "/api/ai/interview-questions",
                json={"category": "Aptitude", "topic": "Ratios"},
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["questions"]), 10)
        self.assertEqual(
            response.json()["questions"][0]["reference_points"],
            ["Explain the approach", "Check the result"],
        )

    def test_technical_verbal_questions_include_key_points(self) -> None:
        generated = {
            "questions": [
                {
                    "i": index,
                    "q": f"Explain {index}.",
                    "reference_points": ["Key point one", "Key point two"],
                }
                for index in range(18)
            ]
        }
        groq_client = self._groq_client(
            _groq_response(json.dumps(generated))
        )

        with patch("ai_routes.httpx.AsyncClient", return_value=groq_client):
            response = self.client.post(
                "/api/ai/technical-questions",
                json={"section": "verbal"},
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(len(response.json()["questions"]), 18)
        self.assertEqual(response.json()["questions"][0]["i"], 0)
        self.assertEqual(
            response.json()["questions"][0]["reference_points"],
            ["Key point one", "Key point two"],
        )

    def test_wrong_hr_criteria_returns_explicit_error_after_retry(self) -> None:
        groq_client = self._groq_client(
            _groq_response(json.dumps(_valid_evaluation())),
            _groq_response(json.dumps(_valid_evaluation())),
        )

        with patch("ai_routes.httpx.AsyncClient", return_value=groq_client):
            response = self.client.post(
                "/api/ai/evaluate",
                json={
                    "mode": "hr",
                    "topic": "Teamwork",
                    "question": "Tell me about a disagreement.",
                    "answer": "I listened and discussed options.",
                },
            )

        self.assertEqual(response.status_code, 502)
        self.assertEqual(groq_client.post.await_count, 2)
        self.assertIn("invalid feedback", response.json()["detail"].lower())

    def test_requires_authentication_for_ai_evaluation(self) -> None:
        self.client.cookies.clear()

        response = self.client.post(
            "/api/ai/evaluate",
            json={
                "mode": "aptitude",
                "topic": "Ratios",
                "question": "Question?",
                "answer": "Answer.",
            },
        )

        self.assertEqual(response.status_code, 401)

    def test_feedback_report_stores_no_candidate_answer(self) -> None:
        response = self.client.post(
            "/api/ai/feedback-reports",
            json={
                "mode": "aptitude",
                "topic": "SQL",
                "question": "What is an index?",
                "reason": "inaccurate",
                "evaluation": {
                    "correctness": "partially_correct",
                    "rubric_scores": [
                        {"criterion": "accuracy", "score": 4},
                        {"criterion": "completeness", "score": 3},
                        {"criterion": "clarity", "score": 5},
                    ],
                },
            },
        )

        self.assertEqual(response.status_code, 201, response.text)
        with Session(self.engine) as db:
            reports = db.scalars(
                select(EvaluationFeedbackReport).where(
                    EvaluationFeedbackReport.user_id == self.user_id
                )
            ).all()
        self.assertEqual(len(reports), 1)
        self.assertEqual(reports[0].reason, "inaccurate")
        self.assertNotIn("candidate_answer", reports[0].evaluation)
        self.assertNotIn("strengths", reports[0].evaluation)

    def test_missing_groq_key_is_an_explicit_service_error(self) -> None:
        groq_client = self._groq_client()
        with (
            patch.dict(os.environ, {"GROQ_API_KEY": ""}),
            patch("ai_routes.httpx.AsyncClient", return_value=groq_client),
        ):
            response = self.client.post(
                "/api/ai/evaluate",
                json={
                    "mode": "aptitude",
                    "topic": "Ratios",
                    "question": "Question?",
                    "answer": "Answer.",
                },
            )

        self.assertEqual(response.status_code, 503)
        self.assertIn("GROQ_API_KEY", response.json()["detail"])
        groq_client.post.assert_not_awaited()
