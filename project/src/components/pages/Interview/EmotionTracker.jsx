import React, { useCallback, useEffect, useRef, useState } from "react";
import { analyzeExpressionFrame } from "../../../services/emotionService";
import "./EmotionTracker.css";

const SAMPLE_INTERVAL_MS = 3000;

export default function EmotionTracker({
  assessmentStarted,
  assessmentComplete,
  isSampling,
  questionNumber,
  hasSubmitted,
  timeExpired,
  sampleCount,
  onAssessmentStart,
  onEmotionSample,
  startScreenClassName = "interview-card start-screen start-only",
  startButtonClassName = "action-btn start-btn",
  startButtonLabel = "Start",
}) {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const cameraRequestRef = useRef(0);
  const onEmotionSampleRef = useRef(onEmotionSample);
  const [cameraStream, setCameraStream] = useState(null);
  const [cameraError, setCameraError] = useState("");
  const [analysisError, setAnalysisError] = useState("");
  const [analysisStatus, setAnalysisStatus] = useState("");

  onEmotionSampleRef.current = onEmotionSample;

  const stopCamera = useCallback(() => {
    cameraRequestRef.current += 1;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraStream(null);
  }, []);

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = cameraStream;
    }

    return () => {
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };
  }, [cameraStream]);

  useEffect(
    () => () => {
      cameraRequestRef.current += 1;
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    },
    []
  );

  useEffect(() => {
    if (isSampling && !assessmentComplete) {
      return;
    }

    cameraRequestRef.current += 1;
    if (streamRef.current) {
      stopCamera();
    }
  }, [assessmentComplete, isSampling, stopCamera]);

  useEffect(() => {
    if (!cameraStream || !isSampling || assessmentComplete) {
      return undefined;
    }

    let requestPending = false;
    let isCancelled = false;
    let requestController = null;

    async function sampleExpression() {
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (
        requestPending ||
        !video ||
        !canvas ||
        video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
        !video.videoWidth ||
        !video.videoHeight
      ) {
        return;
      }

      requestPending = true;
      requestController = new AbortController();

      try {
        const scale = Math.min(1, 320 / video.videoWidth, 240 / video.videoHeight);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        canvas
          .getContext("2d", { alpha: false })
          .drawImage(video, 0, 0, canvas.width, canvas.height);

        const frame = await new Promise((resolve) =>
          canvas.toBlob(resolve, "image/jpeg", 0.65)
        );

        if (!frame) {
          throw new Error("Could not capture a camera frame.");
        }

        const emotion = await analyzeExpressionFrame(
          frame,
          requestController.signal
        );

        if (!isCancelled) {
          setAnalysisError("");
          if (emotion) {
            onEmotionSampleRef.current({
              emotion,
              timestamp: new Date().toISOString(),
              questionNumber,
            });
            setAnalysisStatus("");
          } else {
            setAnalysisStatus("No face detected. Center your face in the camera.");
          }
        }
      } catch (error) {
        if (!isCancelled && error?.name !== "AbortError") {
          setAnalysisStatus("");
          setAnalysisError(
            error?.message ||
              "Emotion analysis is temporarily unavailable. Your timer continues, and analysis will retry."
          );
        }
      } finally {
        requestPending = false;
        requestController = null;
      }
    }

    sampleExpression();
    const intervalId = setInterval(sampleExpression, SAMPLE_INTERVAL_MS);

    return () => {
      isCancelled = true;
      clearInterval(intervalId);
      requestController?.abort();
    };
  }, [assessmentComplete, cameraStream, isSampling, questionNumber]);

  async function handleEnableCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Camera access is unavailable. Your assessment will continue without camera analysis."
      );
      return;
    }

    setCameraError("");
    const requestId = cameraRequestRef.current + 1;
    cameraRequestRef.current = requestId;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          height: { ideal: 240 },
          width: { ideal: 320 },
        },
        audio: false,
      });

      if (cameraRequestRef.current !== requestId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      setCameraStream(stream);
    } catch {
      if (cameraRequestRef.current === requestId) {
        setCameraError(
          "Camera access was not granted. Your assessment will continue without camera analysis."
        );
      }
    }
  }

  function handleStartAssessment() {
    onAssessmentStart();
    void handleEnableCamera();
  }

  if (!assessmentStarted) {
    return (
      <section className={startScreenClassName}>
        <button
          className={startButtonClassName}
          onClick={handleStartAssessment}
          type="button"
        >
          {startButtonLabel}
        </button>
      </section>
    );
  }

  return (
    <section className="emotion-monitor" aria-live="polite">
      <div className="emotion-monitor-copy">
        <strong>
          {assessmentComplete
            ? "Assessment complete — camera stopped"
            : cameraStream
              ? isSampling
                ? "Camera active — analyzing expressions"
                : "Camera active — analysis paused"
              : isSampling && !cameraError
                ? "Waiting for camera permission..."
                : cameraError
                  ? "Camera analysis unavailable"
                  : hasSubmitted || timeExpired
                    ? "Camera stopped for this question"
                    : "Camera is ready"}
        </strong>
        {cameraStream && !assessmentComplete && (
          <span>
            {sampleCount} samples recorded. Analyzing about every 3 seconds;
            samples stay in this assessment session.
          </span>
        )}
        {analysisError && (
          <span className="emotion-error" role="status">
            {analysisError}
          </span>
        )}
        {analysisStatus && (
          <span role="status">
            {analysisStatus}
          </span>
        )}
        {cameraError && (
          <span className="emotion-error" role="status">
            {cameraError}
          </span>
        )}
      </div>

      {cameraStream && !assessmentComplete && (
        <video
          className="emotion-video"
          ref={videoRef}
          autoPlay
          muted
          playsInline
          aria-label="Local camera preview"
        />
      )}

      <canvas className="emotion-canvas" ref={canvasRef} aria-hidden="true" />
    </section>
  );
}
