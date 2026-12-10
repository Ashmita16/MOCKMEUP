from __future__ import annotations

import os
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Depends, HTTPException, Request, status

from auth import require_authenticated_user

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

router = APIRouter(prefix="/api/audio", tags=["audio"])
MAX_TRANSCRIPTION_BYTES = 20 * 1024 * 1024
TRANSCRIPTION_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
SUPPORTED_AUDIO_TYPES = {
    "audio/mp4": "answer.mp4",
    "audio/mpeg": "answer.mp3",
    "audio/ogg": "answer.ogg",
    "audio/wav": "answer.wav",
    "audio/webm": "answer.webm",
    "audio/x-m4a": "answer.m4a",
}


@router.post("/transcribe")
async def transcribe_answer(
    request: Request,
    _user: dict[str, str] = Depends(require_authenticated_user),
) -> dict[str, str]:
    api_key = os.getenv("GROQ_API_KEY", "").strip()
    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="HR voice transcription is not configured. Set GROQ_API_KEY on the backend.",
        )

    content_type = request.headers.get("content-type", "").split(";", maxsplit=1)[0]
    filename = SUPPORTED_AUDIO_TYPES.get(content_type.lower())
    if filename is None:
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Use a supported audio recording format.",
        )

    audio = bytearray()
    async for chunk in request.stream():
        audio.extend(chunk)
        if len(audio) > MAX_TRANSCRIPTION_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                detail="Audio recording is too large. Keep it under 20 MB.",
            )
    if not audio:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The audio recording is empty.",
        )

    try:
        async with httpx.AsyncClient(timeout=90) as client:
            response = await client.post(
                TRANSCRIPTION_URL,
                headers={"Authorization": f"Bearer {api_key}"},
                data={
                    "model": os.getenv(
                        "GROQ_TRANSCRIPTION_MODEL", "whisper-large-v3-turbo"
                    ).strip()
                    or "whisper-large-v3-turbo",
                    "response_format": "json",
                    "prompt": (
                        "Transcribe this interview answer verbatim. Preserve "
                        "spoken words and filler words; do not summarize."
                    ),
                },
                files={
                    "file": (
                        filename,
                        bytes(audio),
                        content_type.lower(),
                    )
                },
            )
    except httpx.TimeoutException as error:
        raise HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="Audio transcription took too long. Please try again.",
        ) from error
    except httpx.RequestError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Could not reach the audio transcription service.",
        ) from error

    if response.status_code in {401, 403}:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The audio transcription service rejected its backend API key.",
        )
    if not response.is_success:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Audio transcription failed. Please try recording again.",
        )

    try:
        payload = response.json()
    except ValueError as error:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The transcription service returned an invalid response.",
        ) from error

    transcript = payload.get("text") if isinstance(payload, dict) else None
    if not isinstance(transcript, str) or not transcript.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="No speech was detected. Try recording your answer again.",
        )
    return {"transcript": transcript.strip()}
