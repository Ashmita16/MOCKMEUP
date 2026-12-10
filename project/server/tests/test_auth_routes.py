from __future__ import annotations

import asyncio
import os
import unittest
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from unittest.mock import patch

import auth_routes
from auth_routes import (
    CredentialsInput,
    PasswordResetInput,
    SignupInput,
    _token_hash,
    login,
    password_hasher,
    refresh_session,
    reset_password,
    router,
    signup,
    verify_email,
)
from fastapi import FastAPI, HTTPException, Response
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from database import Base, get_db
from models import AuthActionToken, AuthSession, User


class AuthRouteTests(unittest.TestCase):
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
        self.db = Session(self.engine)

    def tearDown(self) -> None:
        self.db.close()
        self.engine.dispose()
        self.environment.stop()

    @staticmethod
    def _cookie(response: Response, cookie_name: str) -> str:
        for header in response.headers.getlist("set-cookie"):
            cookie = SimpleCookie()
            cookie.load(header)
            if cookie_name in cookie:
                return cookie[cookie_name].value
        raise AssertionError(f"{cookie_name} cookie was not set")

    @staticmethod
    def _signup_input(
        email: str = "candidate@example.com",
        password: str = "long-password",
    ) -> SignupInput:
        return SignupInput(
            first_name="Taylor",
            last_name="Candidate",
            email=email,
            password=password,
        )

    def test_signup_stores_names_without_signing_the_user_in(self) -> None:
        result = asyncio.run(
            signup(
                self._signup_input(email="Candidate@example.com"),
                self.db,
            )
        )

        user = self.db.scalar(select(User).where(User.email == "candidate@example.com"))
        self.assertIsNotNone(user)
        assert user is not None
        self.assertNotEqual(user.password_hash, "long-password")
        self.assertTrue(password_hasher.verify("long-password", user.password_hash))
        self.assertEqual(result["user"]["id"], str(user.id))
        self.assertEqual(result["user"]["firstName"], "Taylor")
        self.assertEqual(result["user"]["lastName"], "Candidate")
        self.assertEqual(
            result["message"],
            "Account created. Please sign in to continue.",
        )
        self.assertEqual(len(self.db.scalars(select(AuthSession)).all()), 0)

    def test_login_rejects_incorrect_password(self) -> None:
        asyncio.run(
            signup(
                self._signup_input(),
                self.db,
            )
        )

        with self.assertRaises(HTTPException) as raised:
            login(
                CredentialsInput(
                    email="candidate@example.com",
                    password="incorrect-password",
                ),
                Response(),
                self.db,
            )

        self.assertEqual(raised.exception.status_code, 401)

    def test_refresh_rotates_the_refresh_cookie(self) -> None:
        asyncio.run(
            signup(
                self._signup_input(),
                self.db,
            )
        )
        response = Response()
        login(
            CredentialsInput(
                email="candidate@example.com",
                password="long-password",
            ),
            response,
            self.db,
        )
        old_refresh = self._cookie(response, "mockmeup_refresh")
        request = type("Request", (), {"cookies": {"mockmeup_refresh": old_refresh}})()
        refreshed_response = Response()

        result = refresh_session(request, refreshed_response, self.db)

        new_refresh = self._cookie(refreshed_response, "mockmeup_refresh")
        session = self.db.scalar(select(AuthSession))
        self.assertEqual(result["user"]["email"], "candidate@example.com")
        self.assertNotEqual(new_refresh, old_refresh)
        self.assertEqual(session.refresh_token_hash, _token_hash(new_refresh))

    def test_password_reset_revokes_existing_refresh_sessions(self) -> None:
        asyncio.run(
            signup(
                self._signup_input(),
                self.db,
            )
        )
        login(
            CredentialsInput(
                email="candidate@example.com",
                password="long-password",
            ),
            Response(),
            self.db,
        )
        user = self.db.scalar(select(User))
        assert user is not None
        reset_token = "one-time-password-reset-token-value"
        self.db.add(
            AuthActionToken(
                user_id=user.id,
                token_hash=_token_hash(reset_token),
                purpose="password_reset",
                expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
            )
        )
        self.db.commit()

        result = reset_password(
            PasswordResetInput(token=reset_token, password="new-long-password"),
            self.db,
        )

        self.assertTrue(result["passwordUpdated"])
        session = self.db.scalar(select(AuthSession))
        self.assertIsNotNone(session.revoked_at)
        with self.assertRaises(HTTPException):
            reset_password(
                PasswordResetInput(token=reset_token, password="another-password"),
                self.db,
            )

    def test_required_email_verification_blocks_login_until_verified(self) -> None:
        raw_tokens: list[str] = []
        original_new_action_token = auth_routes._new_action_token

        def capture_action_token(db: Session, user: User, purpose: str) -> str:
            token = original_new_action_token(db, user, purpose)
            raw_tokens.append(token)
            return token

        with (
            patch.dict(
                os.environ,
                {
                    "AUTH_REQUIRE_EMAIL_VERIFICATION": "true",
                    "SMTP_HOST": "smtp.example.com",
                    "SMTP_FROM_EMAIL": "no-reply@example.com",
                },
            ),
            patch.object(auth_routes, "_send_verification_email"),
            patch.object(
                auth_routes,
                "_new_action_token",
                side_effect=capture_action_token,
            ),
        ):
            result = asyncio.run(
                signup(
                    self._signup_input(),
                    self.db,
                )
            )

        user = self.db.scalar(select(User))
        self.assertTrue(result["requiresEmailVerification"])
        self.assertIsNone(result["user"])
        self.assertIsNotNone(user)
        assert user is not None
        self.assertFalse(user.email_verified)
        with self.assertRaises(HTTPException) as raised:
            login(
                CredentialsInput(
                    email="candidate@example.com",
                    password="long-password",
                ),
                Response(),
                self.db,
            )
        self.assertEqual(raised.exception.status_code, 403)

        verification_response = verify_email(raw_tokens[0], self.db)

        self.assertEqual(verification_response.status_code, 303)
        self.assertTrue(user.email_verified)
        self.assertEqual(len(self.db.scalars(select(AuthSession)).all()), 0)
        login(
            CredentialsInput(
                email="candidate@example.com",
                password="long-password",
            ),
            Response(),
            self.db,
        )
        self.assertEqual(len(self.db.scalars(select(AuthSession)).all()), 1)

    def test_http_signup_refresh_me_and_logout_flow(self) -> None:
        app = FastAPI()
        app.include_router(router)

        def test_database():
            with Session(self.engine) as session:
                yield session

        app.dependency_overrides[get_db] = test_database
        client = TestClient(app)

        self.assertTrue(client.get("/api/auth/status").json()["configured"])
        self.assertEqual(
            client.post(
                "/api/auth/signup",
                json={"email": "candidate@example.com", "password": "long-password"},
            ).status_code,
            422,
        )

        signup_response = client.post(
            "/api/auth/signup",
            json={
                "first_name": "Taylor",
                "last_name": "Candidate",
                "email": "candidate@example.com",
                "password": "long-password",
            },
        )
        self.assertEqual(signup_response.status_code, 201)
        self.assertNotIn("set-cookie", signup_response.headers)
        self.assertEqual(signup_response.json()["user"]["firstName"], "Taylor")
        self.assertEqual(client.get("/api/auth/me").status_code, 401)

        login_response = client.post(
            "/api/auth/login",
            json={"email": "candidate@example.com", "password": "long-password"},
        )
        self.assertEqual(login_response.status_code, 200)
        self.assertIn("httponly", login_response.headers.get("set-cookie", "").lower())
        self.assertEqual(
            client.get("/api/auth/me").json()["user"]["email"],
            "candidate@example.com",
        )

        profile_response = client.patch(
            "/api/auth/me",
            json={"first_name": "Updated", "last_name": "Candidate"},
        )
        self.assertEqual(profile_response.status_code, 200)
        self.assertEqual(profile_response.json()["user"]["firstName"], "Updated")

        refresh_response = client.post("/api/auth/refresh")
        self.assertEqual(refresh_response.status_code, 200)
        self.assertEqual(refresh_response.json()["user"]["email"], "candidate@example.com")
        self.assertEqual(refresh_response.json()["user"]["firstName"], "Updated")

        logout_response = client.post("/api/auth/logout")
        self.assertEqual(logout_response.status_code, 200)
        self.assertEqual(client.post("/api/auth/refresh").status_code, 401)
