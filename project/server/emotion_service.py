from __future__ import annotations

from typing import Any

import cv2
import numpy as np
from deepface import DeepFace
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from audio_routes import router as audio_router
from ai_routes import router as ai_router
from auth_routes import router as auth_router
from auth import require_authenticated_user
from profile_routes import router as profile_router
import uvicorn


app = FastAPI(
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)
app.include_router(auth_router)
app.include_router(profile_router)
app.include_router(audio_router)
app.include_router(ai_router)

ALLOWED_EMOTIONS = {
    "happy",
    "sad",
    "angry",
    "fear",
    "surprise",
    "disgust",
    "neutral",
}
MAX_FRAME_BYTES = 1_000_000
MAX_FRAME_PIXELS = 640 * 480


@app.post("/api/emotion")
async def analyze_emotion(
    request: Request,
    _user: dict[str, str] = Depends(require_authenticated_user),
) -> dict[str, str | None]:
    content_type = request.headers.get("content-type", "").split(";", maxsplit=1)[0]
    if content_type.lower() != "image/jpeg":
        raise HTTPException(status_code=415, detail="A JPEG frame is required.")

    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_FRAME_BYTES:
                raise HTTPException(status_code=413, detail="Camera frame is too large.")
        except ValueError as error:
            raise HTTPException(status_code=400, detail="Invalid frame size.") from error

    frame_bytes = await request.body()
    if not frame_bytes or len(frame_bytes) > MAX_FRAME_BYTES:
        raise HTTPException(status_code=413, detail="Camera frame is empty or too large.")

    frame = cv2.imdecode(np.frombuffer(frame_bytes, dtype=np.uint8), cv2.IMREAD_COLOR)
    if frame is None:
        raise HTTPException(status_code=400, detail="Camera frame could not be read.")

    height, width = frame.shape[:2]
    if width * height > MAX_FRAME_PIXELS:
        raise HTTPException(status_code=413, detail="Camera frame resolution is too large.")

    try:
        analysis: Any = await run_in_threadpool(
            DeepFace.analyze,
            frame,
            actions=["emotion"],
            enforce_detection=True,
            silent=True,
        )
    except ValueError as error:
        if "face" in str(error).lower():
            return {"emotion": None}
        raise HTTPException(
            status_code=422,
            detail="This frame could not be analyzed.",
        ) from error

    if isinstance(analysis, list):
        analysis = analysis[0] if analysis else None
    if not isinstance(analysis, dict):
        return {"emotion": None}

    emotion = analysis.get("dominant_emotion")
    if emotion not in ALLOWED_EMOTIONS:
        scores = analysis.get("emotion")
        if isinstance(scores, dict):
            emotion = max(scores, key=scores.get, default=None)

    if emotion not in ALLOWED_EMOTIONS:
        return {"emotion": None}

    return {"emotion": emotion}


if __name__ == "__main__":
    uvicorn.run(
        app,
        host="127.0.0.1",
        port=8000,
        access_log=False,
        log_level="warning",
    )
