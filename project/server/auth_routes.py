from __future__ import annotations

import hashlib
import os
import secrets
import smtplib
import uuid
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, RedirectResponse
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token
from pwdlib import PasswordHash
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from auth import (
    ACCESS_COOKIE_NAME,
    ACCESS_TOKEN_SECONDS,
    REFRESH_COOKIE_NAME,
    create_access_token,
    get_jwt_secret,
    require_authenticated_user,
)
from database import get_db
from models import AuthActionToken, AuthSession, User

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

router = APIRouter(prefix="/api/auth", tags=["authentication"])
password_hasher = PasswordHash.recommended()
REFRESH_TOKEN_DAYS = 30
RESET_TOKEN_HOURS = 1


class CredentialsInput(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)


class SignupInput(CredentialsInput):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)

    @field_validator("first_name", "last_name")
    @classmethod
    def require_nonempty_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Name cannot be blank")
        return normalized


class ProfileInput(BaseModel):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)

    @field_validator("first_name", "last_name")
    @classmethod
    def require_nonempty_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Name cannot be blank")
        return normalized


class GoogleCredentialInput(BaseModel):
    credential: str = Field(min_length=1, max_length=8192)


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetInput(BaseModel):
    token: str = Field(min_length=20, max_length=256)
    password: str = Field(min_length=8, max_length=128)


class ChangePasswordInput(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _cookie_secure() -> bool:
    return os.getenv("COOKIE_SECURE", "").strip().lower() in {"1", "true", "yes"} or (
        os.getenv("APP_ENV", "development").strip().lower() == "production"
    )


def _set_auth_cookies(response: Response, user: User, db: Session) -> None:
    access_token = create_access_token(user.id)
    now = datetime.now(timezone.utc)
    raw_refresh_token = secrets.token_urlsafe(48)
    refresh_expires = now + timedelta(days=REFRESH_TOKEN_DAYS)
    db.add(
        AuthSession(
            user_id=user.id,
            refresh_token_hash=_token_hash(raw_refresh_token),
            expires_at=refresh_expires,
        )
    )
    db.commit()
    secure = _cookie_secure()
    response.set_cookie(
        ACCESS_COOKIE_NAME,
        access_token,
        max_age=ACCESS_TOKEN_SECONDS,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api",
    )
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        raw_refresh_token,
        max_age=REFRESH_TOKEN_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/auth",
    )


def _clear_auth_cookies(response: Response) -> None:
    secure = _cookie_secure()
    response.delete_cookie(
        ACCESS_COOKIE_NAME,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api",
    )
    response.delete_cookie(
        REFRESH_COOKIE_NAME,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/auth",
    )


def _refresh_failure(message: str) -> JSONResponse:
    response = JSONResponse(
        status_code=status.HTTP_401_UNAUTHORIZED,
        content={"detail": message},
    )
    _clear_auth_cookies(response)
    return response


def _user_payload(user: User) -> dict[str, Any]:
    return {
        "id": str(user.id),
        "email": user.email,
        "firstName": user.first_name or "",
        "lastName": user.last_name or "",
        "photoUrl": "/api/profile/photo" if user.profile_photo_data else None,
        "progressConsent": user.progress_consent,
    }


def _smtp_settings() -> tuple[str, int, str, str, str]:
    host = os.getenv("SMTP_HOST", "").strip()
    sender = os.getenv("SMTP_FROM_EMAIL", "").strip()
    if not host or not sender:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Password recovery is not configured. Set SMTP_HOST and SMTP_FROM_EMAIL.",
        )
    try:
        port = int(os.getenv("SMTP_PORT", "587"))
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SMTP_PORT must be a valid port number.",
        ) from error
    return (
        host,
        port,
        os.getenv("SMTP_USERNAME", "").strip(),
        os.getenv("SMTP_PASSWORD", ""),
        sender,
    )


def _send_email(email: str, subject: str, content: str) -> None:
    host, port, username, password, sender = _smtp_settings()
    message = EmailMessage()
    message["Subject"] = subject
    message["From"] = sender
    message["To"] = email
    message.set_content(content)

    use_starttls = os.getenv("SMTP_USE_STARTTLS", "true").strip().lower() in {
        "1",
        "true",
        "yes",
    }
    with smtplib.SMTP(host, port, timeout=10) as smtp:
        if use_starttls:
            smtp.starttls()
        if username:
            smtp.login(username, password)
        smtp.send_message(message)


def _send_password_reset_email(email: str, token: str) -> None:
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    reset_url = f"{frontend_url}/auth/reset-password?token={token}"
    _send_email(
        email,
        "Reset your MockMeUp password",
        "Use this link within one hour to reset your MockMeUp password:\n\n"
        f"{reset_url}\n\nIf you did not request this, you can ignore this email.",
    )


def _send_verification_email(email: str, token: str) -> None:
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    verification_url = f"{frontend_url}/api/auth/verify-email?token={token}"
    _send_email(
        email,
        "Verify your MockMeUp email",
        "Use this link to verify your MockMeUp email address:\n\n"
        f"{verification_url}\n\nIf you did not create this account, you can ignore this email.",
    )


def _new_action_token(db: Session, user: User, purpose: str) -> str:
    now = datetime.now(timezone.utc)
    db.execute(
        update(AuthActionToken)
        .where(
            AuthActionToken.user_id == user.id,
            AuthActionToken.purpose == purpose,
            AuthActionToken.consumed_at.is_(None),
        )
        .values(consumed_at=now)
    )
    raw_token = secrets.token_urlsafe(32)
    db.add(
        AuthActionToken(
            user_id=user.id,
            token_hash=_token_hash(raw_token),
            purpose=purpose,
            expires_at=now + timedelta(hours=RESET_TOKEN_HOURS),
        )
    )
    db.commit()
    return raw_token


def _email_verification_required() -> bool:
    setting = os.getenv("AUTH_REQUIRE_EMAIL_VERIFICATION")
    if setting is None:
        return os.getenv("APP_ENV", "development").strip().lower() == "production"
    normalized = setting.strip().lower()
    if normalized in {"1", "true", "yes"}:
        return True
    if normalized in {"0", "false", "no"}:
        return False
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="AUTH_REQUIRE_EMAIL_VERIFICATION must be true or false.",
    )


def _issue_auth_response(response: Response, user: User, db: Session) -> dict[str, Any]:
    _set_auth_cookies(response, user, db)
    return {"user": _user_payload(user)}


@router.get("/status")
def auth_status(db: Session = Depends(get_db)) -> dict[str, bool]:
    try:
        get_jwt_secret()
    except HTTPException:
        return {"configured": False, "googleConfigured": False}
    try:
        db.execute(select(User.id).limit(1))
    except SQLAlchemyError as error:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SQLite is unavailable or the auth tables are missing. Run the Alembic migration.",
        ) from error

    return {
        "configured": True,
        "googleConfigured": bool(os.getenv("GOOGLE_CLIENT_ID", "").strip()),
    }


@router.post("/signup", status_code=status.HTTP_201_CREATED)
async def signup(
    payload: SignupInput,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    requires_verification = _email_verification_required()
    if requires_verification:
        _smtp_settings()
    email = str(payload.email).strip().lower()
    user = User(
        email=email,
        first_name=payload.first_name,
        last_name=payload.last_name,
        password_hash=password_hasher.hash(payload.password),
        email_verified=not requires_verification,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        ) from error

    if requires_verification:
        token = _new_action_token(db, user, "email_verification")
        try:
            await run_in_threadpool(_send_verification_email, user.email, token)
        except (OSError, smtplib.SMTPException) as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Could not send the verification email. Check SMTP settings or request another email.",
            ) from error
        return {
            "user": None,
            "requiresEmailVerification": True,
            "message": "Check your email to verify your account before signing in.",
        }

    return {
        "user": _user_payload(user),
        "requiresEmailVerification": False,
        "message": "Account created. Please sign in to continue.",
    }


@router.post("/login")
def login(
    payload: CredentialsInput,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    email = str(payload.email).strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if (
        user is None
        or user.password_hash is None
        or not password_hasher.verify(payload.password, user.password_hash)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Email or password is incorrect.",
        )
    if not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Verify your email address before signing in.",
        )
    return _issue_auth_response(response, user, db)


@router.post("/google")
def google_login(
    payload: GoogleCredentialInput,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    client_id = os.getenv("GOOGLE_CLIENT_ID", "").strip()
    if not client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google sign-in is not configured on the server.",
        )

    try:
        claims = id_token.verify_oauth2_token(
            payload.credential,
            GoogleRequest(timeout=5),
            audience=client_id,
        )
    except (ValueError, GoogleAuthError) as error:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google credential is invalid or expired.",
        ) from error

    email = claims.get("email")
    subject = claims.get("sub")
    if (
        not isinstance(email, str)
        or not isinstance(subject, str)
        or claims.get("email_verified") is not True
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google did not provide a verified email address.",
        )

    user = db.scalar(select(User).where(User.google_subject == subject))
    first_name = claims.get("given_name")
    last_name = claims.get("family_name")
    first_name = first_name.strip() if isinstance(first_name, str) else None
    last_name = last_name.strip() if isinstance(last_name, str) else None
    if user is None:
        user = db.scalar(select(User).where(User.email == email.lower()))
        if user is None:
            user = User(
                email=email.lower(),
                google_subject=subject,
                email_verified=True,
                first_name=first_name or None,
                last_name=last_name or None,
            )
            db.add(user)
        else:
            user.google_subject = subject
            user.email_verified = True
            user.first_name = user.first_name or first_name or None
            user.last_name = user.last_name or last_name or None
        try:
            db.commit()
        except IntegrityError as error:
            db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This Google account could not be linked.",
            ) from error

    return _issue_auth_response(response, user, db)


@router.get("/verify-email")
def verify_email(
    token: str,
    db: Session = Depends(get_db),
) -> RedirectResponse:
    action_token = db.scalar(
        select(AuthActionToken).where(
            AuthActionToken.token_hash == _token_hash(token),
            AuthActionToken.purpose == "email_verification",
            AuthActionToken.consumed_at.is_(None),
        )
    )
    now = datetime.now(timezone.utc)
    if action_token is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This verification link is invalid or has already been used.",
        )
    expires_at = action_token.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This verification link has expired. Request a new one.",
        )
    user = db.get(User, action_token.user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This verification link is invalid.",
        )
    user.email_verified = True
    action_token.consumed_at = now
    db.commit()
    frontend_url = os.getenv("FRONTEND_URL", "http://localhost:5173").rstrip("/")
    return RedirectResponse(
        f"{frontend_url}/auth/callback",
        status_code=status.HTTP_303_SEE_OTHER,
    )


@router.post("/verification/resend")
async def resend_verification(
    payload: PasswordResetRequest,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    _smtp_settings()
    email = str(payload.email).strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is not None and not user.email_verified:
        token = _new_action_token(db, user, "email_verification")
        try:
            await run_in_threadpool(_send_verification_email, user.email, token)
        except (OSError, smtplib.SMTPException) as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Could not send the verification email. Check SMTP settings.",
            ) from error
    return {"message": "If the account needs verification, an email was sent."}


@router.post("/refresh", response_model=None)
def refresh_session(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, Any] | JSONResponse:
    raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_token:
        return _refresh_failure("Sign in to continue.")

    auth_session = db.scalar(
        select(AuthSession).where(
            AuthSession.refresh_token_hash == _token_hash(raw_token)
        )
    )
    now = datetime.now(timezone.utc)
    if auth_session is None or auth_session.revoked_at is not None:
        return _refresh_failure(
            "Your session has expired. Please sign in again."
        )
    expires_at = auth_session.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        auth_session.revoked_at = now
        db.commit()
        return _refresh_failure(
            "Your session has expired. Please sign in again."
        )

    user = db.get(User, auth_session.user_id)
    if user is None:
        auth_session.revoked_at = now
        db.commit()
        return _refresh_failure("Your account is no longer available.")

    access_token = create_access_token(user.id)
    new_refresh_token = secrets.token_urlsafe(48)
    auth_session.refresh_token_hash = _token_hash(new_refresh_token)
    auth_session.expires_at = now + timedelta(days=REFRESH_TOKEN_DAYS)
    db.commit()
    secure = _cookie_secure()
    response.set_cookie(
        ACCESS_COOKIE_NAME,
        access_token,
        max_age=ACCESS_TOKEN_SECONDS,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api",
    )
    response.set_cookie(
        REFRESH_COOKIE_NAME,
        new_refresh_token,
        max_age=REFRESH_TOKEN_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/auth",
    )
    return {"user": _user_payload(user)}


@router.post("/logout")
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    raw_token = request.cookies.get(REFRESH_COOKIE_NAME)
    if raw_token:
        auth_session = db.scalar(
            select(AuthSession).where(
                AuthSession.refresh_token_hash == _token_hash(raw_token)
            )
        )
        if auth_session is not None and auth_session.revoked_at is None:
            auth_session.revoked_at = datetime.now(timezone.utc)
            db.commit()
    _clear_auth_cookies(response)
    return {"signedOut": True}


@router.post("/change-password")
def change_password(
    payload: ChangePasswordInput,
    response: Response,
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    profile = db.get(User, uuid.UUID(user["id"]))
    if profile is None or profile.password_hash is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This account does not use a password sign-in.",
        )
    if not password_hasher.verify(payload.current_password, profile.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your current password is incorrect.",
        )
    profile.password_hash = password_hasher.hash(payload.new_password)
    now = datetime.now(timezone.utc)
    for session in profile.sessions:
        session.revoked_at = now
    db.commit()
    _clear_auth_cookies(response)
    return {"passwordChanged": True}


@router.get("/me")
def current_user(
    user: dict[str, str] = Depends(require_authenticated_user),
) -> dict[str, dict[str, str]]:
    return {"user": user}


@router.patch("/me")
def update_profile(
    payload: ProfileInput,
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, dict[str, Any]]:
    profile = db.get(User, uuid.UUID(user["id"]))
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Your account is no longer available.",
        )
    profile.first_name = payload.first_name
    profile.last_name = payload.last_name
    db.commit()
    return {"user": _user_payload(profile)}


@router.post("/forgot-password")
async def forgot_password(
    payload: PasswordResetRequest,
    db: Session = Depends(get_db),
) -> dict[str, str]:
    _smtp_settings()
    email = str(payload.email).strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is not None and user.password_hash is not None:
        token = _new_action_token(db, user, "password_reset")
        try:
            await run_in_threadpool(_send_password_reset_email, user.email, token)
        except (OSError, smtplib.SMTPException) as error:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Could not send the password reset email. Check SMTP settings.",
            ) from error
    return {"message": "If an account exists, password reset instructions were sent."}


@router.post("/reset-password")
def reset_password(
    payload: PasswordResetInput,
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    token = db.scalar(
        select(AuthActionToken).where(
            AuthActionToken.token_hash == _token_hash(payload.token),
            AuthActionToken.purpose == "password_reset",
            AuthActionToken.consumed_at.is_(None),
        )
    )
    now = datetime.now(timezone.utc)
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or expired.",
        )
    expires_at = token.expires_at
    if expires_at.tzinfo is None:
        expires_at = expires_at.replace(tzinfo=timezone.utc)
    if expires_at <= now:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or expired.",
        )

    user = db.get(User, token.user_id)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This password reset link is invalid or expired.",
        )
    user.password_hash = password_hasher.hash(payload.password)
    token.consumed_at = now
    for session in user.sessions:
        session.revoked_at = now
    db.commit()
    return {"passwordUpdated": True}
