from __future__ import annotations

import asyncio
import os
import uuid
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import auth
import jwt
from fastapi import HTTPException


class FakeUser:
    id = uuid.uuid4()
    email = "candidate@example.com"
    first_name = "Test"
    last_name = "Candidate"


class FakeDatabase:
    def get(self, _model: object, user_id: uuid.UUID) -> FakeUser | None:
        return FakeUser if user_id == FakeUser.id else None


class RequireAuthenticatedUserTests(unittest.TestCase):
    def setUp(self) -> None:
        self.environment = patch.dict(
            os.environ,
            {"JWT_SECRET_KEY": "test-secret-key-with-at-least-32-characters"},
            clear=False,
        )
        self.environment.start()

    def tearDown(self) -> None:
        self.environment.stop()

    def test_creates_and_decodes_access_jwt(self) -> None:
        token = auth.create_access_token(FakeUser.id)

        payload = auth.decode_access_token(token)

        self.assertEqual(payload["sub"], str(FakeUser.id))
        self.assertEqual(payload["type"], "access")
        self.assertEqual(payload["aud"], auth.JWT_AUDIENCE)

    def test_rejects_token_signed_with_another_secret(self) -> None:
        token = auth.create_access_token(FakeUser.id)
        with patch.dict(
            os.environ,
            {"JWT_SECRET_KEY": "a-different-secret-key-with-at-least-32"},
        ):
            with self.assertRaises(HTTPException) as raised:
                auth.decode_access_token(token)

        self.assertEqual(raised.exception.status_code, 401)

    def test_rejects_expired_access_jwt(self) -> None:
        token = jwt.encode(
            {
                "sub": str(FakeUser.id),
                "iss": auth.JWT_ISSUER,
                "aud": auth.JWT_AUDIENCE,
                "iat": 1,
                "exp": 2,
                "type": "access",
            },
            os.environ["JWT_SECRET_KEY"],
            algorithm="HS256",
        )

        with self.assertRaises(HTTPException) as raised:
            auth.decode_access_token(token)

        self.assertEqual(raised.exception.status_code, 401)

    def test_requires_an_access_token(self) -> None:
        request = SimpleNamespace(cookies={}, headers={})

        with self.assertRaises(HTTPException) as raised:
            asyncio.run(auth.require_authenticated_user(request, FakeDatabase()))

        self.assertEqual(raised.exception.status_code, 401)

    def test_accepts_valid_jwt_from_http_only_cookie(self) -> None:
        token = auth.create_access_token(FakeUser.id)
        request = SimpleNamespace(
            cookies={auth.ACCESS_COOKIE_NAME: token},
            headers={},
        )

        user = asyncio.run(
            auth.require_authenticated_user(request, FakeDatabase())
        )

        self.assertEqual(
            user,
            {
                "id": str(FakeUser.id),
                "email": FakeUser.email,
                "firstName": FakeUser.first_name,
                "lastName": FakeUser.last_name,
            },
        )

    def test_missing_jwt_secret_is_reported_as_unavailable(self) -> None:
        with patch.dict(os.environ, {"JWT_SECRET_KEY": ""}):
            with self.assertRaises(HTTPException) as raised:
                auth.create_access_token(FakeUser.id)

        self.assertEqual(raised.exception.status_code, 503)
