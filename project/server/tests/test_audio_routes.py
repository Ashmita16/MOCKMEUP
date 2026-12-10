from __future__ import annotations

import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from audio_routes import MAX_TRANSCRIPTION_BYTES, router
from auth import ACCESS_COOKIE_NAME, create_access_token
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from database import Base, get_db
from models import User


class AudioRouteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.environment = patch.dict(
            os.environ,
            {
                "JWT_SECRET_KEY": "test-secret-key-with-at-least-32-characters",
                "GROQ_API_KEY": "test-groq-key",
                "GROQ_TRANSCRIPTION_MODEL": "whisper-large-v3-turbo",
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

    def test_requires_an_authenticated_user(self) -> None:
        self.client.cookies.clear()

        response = self.client.post(
            "/api/audio/transcribe",
            content=b"audio",
            headers={"Content-Type": "audio/webm"},
        )

        self.assertEqual(response.status_code, 401)

    def test_rejects_unsupported_audio_type(self) -> None:
        response = self.client.post(
            "/api/audio/transcribe",
            content=b"audio",
            headers={"Content-Type": "application/octet-stream"},
        )

        self.assertEqual(response.status_code, 415)

    def test_rejects_empty_audio(self) -> None:
        response = self.client.post(
            "/api/audio/transcribe",
            content=b"",
            headers={"Content-Type": "audio/webm"},
        )

        self.assertEqual(response.status_code, 400)

    def test_rejects_audio_above_size_limit(self) -> None:
        response = self.client.post(
            "/api/audio/transcribe",
            content=b"a" * (MAX_TRANSCRIPTION_BYTES + 1),
            headers={"Content-Type": "audio/webm"},
        )

        self.assertEqual(response.status_code, 413)

    def test_transcribes_audio_through_groq(self) -> None:
        groq_client = AsyncMock()
        groq_client.__aenter__.return_value = groq_client
        groq_client.__aexit__.return_value = None
        groq_client.post.return_value = httpx.Response(
            200,
            json={"text": "I led a project and improved the process."},
        )

        with patch("audio_routes.httpx.AsyncClient", return_value=groq_client):
            response = self.client.post(
                "/api/audio/transcribe",
                content=b"recorded audio",
                headers={"Content-Type": "audio/webm;codecs=opus"},
            )

        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(
            response.json(),
            {"transcript": "I led a project and improved the process."},
        )
        self.assertEqual(
            groq_client.post.await_args.kwargs["files"]["file"][0],
            "answer.webm",
        )
        self.assertEqual(
            groq_client.post.await_args.kwargs["data"]["model"],
            "whisper-large-v3-turbo",
        )

    def test_reports_missing_backend_groq_key(self) -> None:
        with patch.dict(os.environ, {"GROQ_API_KEY": ""}):
            response = self.client.post(
                "/api/audio/transcribe",
                content=b"recorded audio",
                headers={"Content-Type": "audio/webm"},
            )

        self.assertEqual(response.status_code, 503)
