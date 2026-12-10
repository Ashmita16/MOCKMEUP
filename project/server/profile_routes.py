from __future__ import annotations

import base64
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from auth import require_authenticated_user
from auth_routes import _clear_auth_cookies, _user_payload, password_hasher
from database import get_db
from models import EvaluationFeedbackReport, PracticeSession, User

router = APIRouter(prefix="/api/profile", tags=["profile"])
MAX_PROFILE_PHOTO_BYTES = 512 * 1024
EXPERIENCE_LEVELS = {
    "fresher",
    "1-2 years",
    "3-5 years",
    "5+ years",
}
PRACTICE_MODES = {"aptitude", "technical", "hr"}


class ProfileUpdateInput(BaseModel):
    first_name: str = Field(min_length=1, max_length=80)
    last_name: str = Field(min_length=1, max_length=80)
    bio: str = Field(default="", max_length=500)
    target_role: str = Field(default="", max_length=120)
    experience_level: str | None = None

    @field_validator("first_name", "last_name")
    @classmethod
    def require_nonempty_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Name cannot be blank.")
        return normalized

    @field_validator("bio", "target_role")
    @classmethod
    def normalize_optional_text(cls, value: str) -> str:
        return value.strip()

    @field_validator("experience_level")
    @classmethod
    def validate_experience_level(cls, value: str | None) -> str | None:
        normalized = value.strip() if value else ""
        if not normalized:
            return None
        if normalized not in EXPERIENCE_LEVELS:
            raise ValueError("Choose a supported experience level.")
        return normalized


class TopicScoreInput(BaseModel):
    topic: str = Field(min_length=1, max_length=160)
    score_percent: float = Field(ge=0, le=100)


class RubricScoreInput(BaseModel):
    criterion: str = Field(min_length=1, max_length=32)
    score: int = Field(ge=0, le=5)
    evidence: str = Field(min_length=1, max_length=280)


class EvaluationReportItemInput(BaseModel):
    topic: str = Field(min_length=1, max_length=160)
    question: str = Field(min_length=1, max_length=1200)
    correctness: Literal["correct", "partially_correct", "incorrect"]
    strengths: list[str] = Field(default_factory=list, max_length=8)
    areas_for_improvement: list[str] = Field(default_factory=list, max_length=8)
    ideal_answer: str = Field(min_length=1, max_length=2000)
    rubric_scores: list[RubricScoreInput] = Field(default_factory=list, max_length=3)

    @field_validator("topic", "question", "ideal_answer")
    @classmethod
    def normalize_report_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Feedback report text cannot be blank.")
        return normalized

    @field_validator("strengths", "areas_for_improvement")
    @classmethod
    def normalize_feedback_items(cls, values: list[str]) -> list[str]:
        normalized = [value.strip() for value in values]
        if any(not value or len(value) > 400 for value in normalized):
            raise ValueError("Feedback items must contain 1 to 400 characters.")
        return normalized


class FeedbackSummaryInput(BaseModel):
    correct: int = Field(default=0, ge=0)
    partially_correct: int = Field(default=0, ge=0)
    incorrect: int = Field(default=0, ge=0)
    unanswered: int = Field(default=0, ge=0)
    attempted: int = Field(default=0, ge=0)
    evaluations: list[EvaluationReportItemInput] = Field(
        default_factory=list, max_length=100
    )


class PracticeSessionInput(BaseModel):
    client_session_id: uuid.UUID
    mode: Literal["aptitude", "technical", "hr"]
    topic: str = Field(min_length=1, max_length=160)
    duration_seconds: int = Field(ge=0, le=4 * 60 * 60)
    score_percent: float | None = Field(default=None, ge=0, le=100)
    topic_scores: list[TopicScoreInput] = Field(default_factory=list, max_length=100)
    feedback_summary: FeedbackSummaryInput | None = None
    speaking_rate_wpm: float | None = Field(default=None, ge=0, le=500)
    filler_rate_per_minute: float | None = Field(default=None, ge=0, le=300)
    camera_facing_percent: float | None = Field(default=None, ge=0, le=100)
    camera_sample_count: int | None = Field(default=None, ge=0, le=100000)


class DeleteAccountInput(BaseModel):
    confirmation: Literal["DELETE"]
    current_password: str | None = None


def _get_profile(user: dict[str, str], db: Session) -> User:
    profile = db.get(User, uuid.UUID(user["id"]))
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Your account is no longer available.",
        )
    return profile


def _profile_payload(profile: User) -> dict[str, Any]:
    return {
        **_user_payload(profile),
        "bio": profile.bio or "",
        "targetRole": profile.target_role or "",
        "experienceLevel": profile.experience_level or "",
        "memberSince": profile.created_at.isoformat(),
        "photoUrl": "/api/profile/photo" if profile.profile_photo_data else None,
        "progressConsent": profile.progress_consent,
        "hasPassword": profile.password_hash is not None,
        "progressConsentUpdatedAt": (
            profile.progress_consent_at.isoformat()
            if profile.progress_consent_at
            else None
        ),
    }


def _session_payload(session: PracticeSession) -> dict[str, Any]:
    return {
        "id": str(session.id),
        "mode": session.mode,
        "topic": session.topic,
        "completedAt": session.completed_at.isoformat(),
        "durationSeconds": session.duration_seconds,
        "scorePercent": session.score_percent,
        "topicScores": [
            {"topic": item["topic"], "scorePercent": item["score_percent"]}
            for item in session.topic_scores
        ],
        "feedbackSummary": session.feedback_summary,
        "deliveryMetrics": {
            "speakingRateWpm": session.speaking_rate_wpm,
            "fillerRatePerMinute": session.filler_rate_per_minute,
            "cameraFacingPercent": session.camera_facing_percent,
            "cameraSampleCount": session.camera_sample_count,
        },
    }


def _as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def _streak_days(sessions: list[PracticeSession]) -> int:
    session_days = sorted(
        {_as_utc(session.completed_at).date() for session in sessions},
        reverse=True,
    )
    if not session_days:
        return 0

    today = datetime.now(timezone.utc).date()
    if session_days[0] < today - timedelta(days=1):
        return 0

    streak = 0
    expected_day = session_days[0]
    for session_day in session_days:
        if session_day != expected_day:
            break
        streak += 1
        expected_day -= timedelta(days=1)
    return streak


def _progress_payload(sessions: list[PracticeSession]) -> dict[str, Any]:
    ordered = sorted(sessions, key=lambda session: _as_utc(session.completed_at))
    counts = {mode: 0 for mode in PRACTICE_MODES}
    score_history: dict[str, list[dict[str, Any]]] = {
        mode: [] for mode in PRACTICE_MODES
    }
    topic_values: dict[str, dict[str, list[float]]] = {
        mode: defaultdict(list) for mode in PRACTICE_MODES
    }
    delivery_history: dict[str, list[dict[str, Any]]] = {
        "speakingRateWpm": [],
        "fillerRatePerMinute": [],
        "cameraFacingPercent": [],
    }

    for session in ordered:
        counts[session.mode] = counts.get(session.mode, 0) + 1
        session_date = _as_utc(session.completed_at).isoformat()
        if session.score_percent is not None:
            score_history[session.mode].append(
                {
                    "date": session_date,
                    "score": session.score_percent,
                    "topic": session.topic,
                }
            )
        for item in session.topic_scores:
            topic_values[session.mode][item["topic"]].append(
                float(item["score_percent"])
            )
        for key in delivery_history:
            value = getattr(session, _delivery_field_name(key))
            if value is not None:
                delivery_history[key].append({"date": session_date, "value": value})

    topic_performance = {
        mode: sorted(
            (
                {
                    "topic": topic,
                    "averageScore": round(sum(values) / len(values), 1),
                    "attempts": len(values),
                }
                for topic, values in topics.items()
            ),
            key=lambda item: (item["averageScore"], item["topic"]),
        )
        for mode, topics in topic_values.items()
    }
    score_stats: dict[str, dict[str, float | None]] = {}
    for mode, history in score_history.items():
        scores = [item["score"] for item in history]
        score_stats[mode] = {
            "best": max(scores) if scores else None,
            "average": round(sum(scores) / len(scores), 1) if scores else None,
            "recent": scores[-1] if scores else None,
        }

    last_session = ordered[-1] if ordered else None
    total_seconds = sum(session.duration_seconds for session in ordered)
    return {
        "totalSessions": len(ordered),
        "sessionsByMode": counts,
        "streakDays": _streak_days(ordered),
        "practiceSeconds": total_seconds,
        "lastSession": _session_payload(last_session) if last_session else None,
        "continuePath": (
            {
                "aptitude": "/aptitude",
                "technical": "/technical",
                "hr": "/hr",
            }.get(last_session.mode)
            if last_session
            else None
        ),
        "scoreHistory": score_history,
        "scoreStats": score_stats,
        "topicPerformance": topic_performance,
        "deliveryHistory": delivery_history,
    }


def _delivery_field_name(key: str) -> str:
    return {
        "speakingRateWpm": "speaking_rate_wpm",
        "fillerRatePerMinute": "filler_rate_per_minute",
        "cameraFacingPercent": "camera_facing_percent",
    }[key]


def _image_signature_matches(content_type: str, data: bytes) -> bool:
    if content_type == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if content_type == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False


@router.get("")
def get_profile(
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _get_profile(user, db)
    sessions = db.scalars(
        select(PracticeSession)
        .where(PracticeSession.user_id == profile.id)
        .order_by(PracticeSession.completed_at.desc())
    ).all()
    return {
        "profile": _profile_payload(profile),
        "progress": _progress_payload(sessions),
        "sessions": [_session_payload(session) for session in sessions],
    }


@router.patch("")
def update_profile(
    payload: ProfileUpdateInput,
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _get_profile(user, db)
    profile.first_name = payload.first_name
    profile.last_name = payload.last_name
    profile.bio = payload.bio or None
    profile.target_role = payload.target_role or None
    profile.experience_level = payload.experience_level
    profile.progress_consent = True
    db.commit()
    return {"profile": _profile_payload(profile)}


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
def save_practice_session(
    payload: PracticeSessionInput,
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _get_profile(user, db)
    existing = db.scalar(
        select(PracticeSession).where(
            PracticeSession.user_id == profile.id,
            PracticeSession.client_session_id == payload.client_session_id,
        )
    )
    if existing is not None:
        return {"session": _session_payload(existing), "duplicate": True}

    session = PracticeSession(
        user_id=profile.id,
        client_session_id=payload.client_session_id,
        mode=payload.mode,
        topic=payload.topic.strip(),
        duration_seconds=payload.duration_seconds,
        score_percent=payload.score_percent,
        topic_scores=[score.model_dump() for score in payload.topic_scores],
        feedback_summary=(
            payload.feedback_summary.model_dump()
            if payload.feedback_summary
            else None
        ),
        speaking_rate_wpm=payload.speaking_rate_wpm,
        filler_rate_per_minute=payload.filler_rate_per_minute,
        camera_facing_percent=payload.camera_facing_percent,
        camera_sample_count=payload.camera_sample_count,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return {"session": _session_payload(session), "duplicate": False}


@router.put("/photo")
async def upload_profile_photo(
    request: Request,
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    content_type = request.headers.get("content-type", "").split(";", maxsplit=1)[0]
    if content_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Choose a JPEG, PNG, or WebP profile photo.",
        )
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_PROFILE_PHOTO_BYTES:
                raise HTTPException(
                    status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                    detail="Profile photos must be 512 KB or smaller.",
                )
        except ValueError as error:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid profile photo size.",
            ) from error

    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > MAX_PROFILE_PHOTO_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Profile photos must be 512 KB or smaller.",
            )
        chunks.append(chunk)
    photo_data = b"".join(chunks)
    if not _image_signature_matches(content_type, photo_data):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The uploaded file does not match its image type.",
        )

    profile = _get_profile(user, db)
    profile.profile_photo_data = photo_data
    profile.profile_photo_type = content_type
    db.commit()
    return {"user": _user_payload(profile), "photoUrl": "/api/profile/photo"}


@router.get("/photo")
def get_profile_photo(
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> Response:
    profile = _get_profile(user, db)
    if profile.profile_photo_data is None or profile.profile_photo_type is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No profile photo has been uploaded.",
        )
    return Response(
        content=profile.profile_photo_data,
        media_type=profile.profile_photo_type,
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/photo")
def delete_profile_photo(
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    profile = _get_profile(user, db)
    profile.profile_photo_data = None
    profile.profile_photo_type = None
    db.commit()
    return {"user": _user_payload(profile), "photoUrl": None}


@router.get("/export")
def export_profile_data(
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> JSONResponse:
    profile = _get_profile(user, db)
    sessions = db.scalars(
        select(PracticeSession)
        .where(PracticeSession.user_id == profile.id)
        .order_by(PracticeSession.completed_at.asc())
    ).all()
    feedback_reports = db.scalars(
        select(EvaluationFeedbackReport)
        .where(EvaluationFeedbackReport.user_id == profile.id)
        .order_by(EvaluationFeedbackReport.created_at.asc())
    ).all()
    export = {
        "profile": _profile_payload(profile),
        "profilePhoto": (
            {
                "contentType": profile.profile_photo_type,
                "base64": base64.b64encode(profile.profile_photo_data).decode("ascii"),
            }
            if profile.profile_photo_data and profile.profile_photo_type
            else None
        ),
        "practiceSessions": [_session_payload(session) for session in sessions],
        "aiFeedbackReports": [
            {
                "mode": report.mode,
                "topic": report.topic,
                "question": report.question,
                "reason": report.reason,
                "evaluation": report.evaluation,
                "createdAt": (
                    report.created_at.isoformat() if report.created_at else None
                ),
            }
            for report in feedback_reports
        ],
        "privacy": {
            "practiceProgressSavedAutomatically": True,
            "rawAudioVideoStored": False,
            "deepFaceEmotionLabelsStored": False,
            "candidateAnswersStoredWithFeedbackReports": False,
        },
    }
    return JSONResponse(
        content=export,
        headers={
            "Content-Disposition": 'attachment; filename="mockmeup-data.json"',
            "Cache-Control": "no-store",
        },
    )


@router.delete("/account")
def delete_account(
    payload: DeleteAccountInput,
    response: Response,
    user: dict[str, str] = Depends(require_authenticated_user),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    profile = _get_profile(user, db)
    if profile.password_hash is not None:
        if not payload.current_password or not password_hasher.verify(
            payload.current_password, profile.password_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your current password is incorrect.",
            )
    db.delete(profile)
    db.commit()
    _clear_auth_cookies(response)
    return {"deleted": True}
