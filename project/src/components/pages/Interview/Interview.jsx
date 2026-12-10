import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../../auth/useAuth";
import AuthenticatedPageHeader from "../../AuthenticatedPageHeader";
import {
  evaluateInterviewAnswer,
  generateInterviewQuestions,
  generateQuestionHint,
  reportEvaluationFeedback,
} from "../../../services/groqService";
import { transcribeAudio } from "../../../services/audioService";
import EmotionTracker from "./EmotionTracker";
import "./Interview.css";

const QUESTION_TIME_SECONDS = 120;
const EMOTION_LABELS = [
  "happy",
  "sad",
  "angry",
  "fear",
  "surprise",
  "disgust",
  "neutral",
];

function getDeliveryMetrics(transcript, durationSeconds) {
  const words = transcript.trim().split(/\s+/).filter(Boolean);
  if (!words.length || durationSeconds < 3) {
    return null;
  }
  const fillerWords =
    transcript.match(/\b(?:um+|uh+|erm+|hmm+)\b/gi) || [];
  const durationMinutes = durationSeconds / 60;
  return {
    durationSeconds,
    wordCount: words.length,
    fillerCount: fillerWords.length,
    speakingRateWpm: Math.round(words.length / durationMinutes),
    fillerRatePerMinute:
      Math.round((fillerWords.length / durationMinutes) * 10) / 10,
  };
}

export default function Interview() {
  const location = useLocation();
  const navigate = useNavigate();
  const { savePracticeSession } = useAuth();
  const isHrMode =
    location.pathname === "/hr" ||
    (location.state?.category || "").toLowerCase().includes("hr");
  const category =
    location.state?.category || (isHrMode ? "HR Interview" : "Aptitude Practice");
  const topic =
    location.state?.topic || (isHrMode ? "HR Interview" : "General Aptitude");

  const [questions, setQuestions] = useState([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [timeLeft, setTimeLeft] = useState(QUESTION_TIME_SECONDS);
  const [timeExpired, setTimeExpired] = useState(false);
  const [timeoutChoice, setTimeoutChoice] = useState(null);
  const [userAnswer, setUserAnswer] = useState("");
  const [submittedAnswer, setSubmittedAnswer] = useState("");
  const [isRecording, setIsRecording] = useState(false);
  const [isStartingRecording, setIsStartingRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState("");
  const [recordingDurationSeconds, setRecordingDurationSeconds] = useState(0);
  const [submittedDeliveryMetrics, setSubmittedDeliveryMetrics] = useState(null);
  const [evaluation, setEvaluation] = useState(null);
  const [evaluationLoading, setEvaluationLoading] = useState(false);
  const [evaluationError, setEvaluationError] = useState("");
  const [showReportForm, setShowReportForm] = useState(false);
  const [reportReason, setReportReason] = useState("inaccurate");
  const [reportState, setReportState] = useState("");
  const [reportError, setReportError] = useState("");
  const [hint, setHint] = useState("");
  const [hintLoading, setHintLoading] = useState(false);
  const [hintError, setHintError] = useState("");
  const [requestNumber, setRequestNumber] = useState(0);
  const [assessmentStarted, setAssessmentStarted] = useState(false);
  const [assessmentComplete, setAssessmentComplete] = useState(false);
  const [emotionSamples, setEmotionSamples] = useState([]);
  const [answerResults, setAnswerResults] = useState([]);
  const [sessionSaveState, setSessionSaveState] = useState("");
  const [sessionSaveError, setSessionSaveError] = useState("");

  const deadlineRef = useRef(null);
  const timerRef = useRef(null);
  const timeExpiredRef = useRef(false);
  const submittedRef = useRef(false);
  const evaluationRequestRef = useRef(false);
  const hintRequestRef = useRef(false);
  const sessionStartedAtRef = useRef(null);
  const sessionSaveAttemptedRef = useRef(false);
  const audioRecorderRef = useRef(null);
  const audioStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const audioRecordingRequestRef = useRef(0);
  const audioTranscriptionAbortRef = useRef(null);
  const audioStartPendingRef = useRef(false);

  const currentQuestion = questions[currentIndex];

  function stopAudioStream(stream = audioStreamRef.current) {
    stream?.getTracks().forEach((track) => track.stop());
    if (stream === audioStreamRef.current) {
      audioStreamRef.current = null;
    }
  }

  function discardAudioRecording() {
    audioTranscriptionAbortRef.current?.abort();
    audioTranscriptionAbortRef.current = null;
    const recorder = audioRecorderRef.current;
    if (recorder) {
      recorder.onstop = null;
      recorder.ondataavailable = null;
      recorder.onerror = null;
      if (recorder.state === "recording") {
        recorder.stop();
      }
    }
    stopAudioStream();
    audioRecorderRef.current = null;
    audioChunksRef.current = [];
  }

  function stopRecording() {
    if (audioRecorderRef.current?.state === "recording") {
      audioRecorderRef.current.stop();
    }
  }

  async function startHrRecording() {
    if (
      audioStartPendingRef.current ||
      isRecording ||
      isTranscribing ||
      hasSubmitted ||
      timeExpired
    ) {
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setTranscriptionError(
        "Audio recording is not supported in this browser. Try a recent version of Chrome or Edge."
      );
      return;
    }

    audioStartPendingRef.current = true;
    setIsStartingRecording(true);
    setTranscriptionError("");
    setRecordingDurationSeconds(0);
    setSubmittedDeliveryMetrics(null);
    const requestId = audioRecordingRequestRef.current + 1;
    audioRecordingRequestRef.current = requestId;

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (requestId !== audioRecordingRequestRef.current) {
        stopAudioStream(stream);
        return;
      }

      const supportedMimeType = [
        "audio/webm;codecs=opus",
        "audio/webm",
        "audio/mp4",
        "audio/ogg",
      ].find((mimeType) => MediaRecorder.isTypeSupported(mimeType));
      const recorder = supportedMimeType
        ? new MediaRecorder(stream, { mimeType: supportedMimeType })
        : new MediaRecorder(stream);
      const startedAt = Date.now();
      const questionIndex = currentIndex;
      let recordingFailed = false;
      audioRecorderRef.current = recorder;
      audioStreamRef.current = stream;
      audioChunksRef.current = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          audioChunksRef.current.push(event.data);
        }
      };
      recorder.onerror = () => {
        recordingFailed = true;
        setTranscriptionError(
          "The recording failed. Check your microphone and try again."
        );
        if (recorder.state === "recording") {
          recorder.stop();
        }
      };
      recorder.onstop = async () => {
        stopAudioStream(stream);
        if (audioRecorderRef.current === recorder) {
          audioRecorderRef.current = null;
        }
        if (requestId !== audioRecordingRequestRef.current) {
          return;
        }
        setIsRecording(false);
        const durationSeconds = (Date.now() - startedAt) / 1000;
        setRecordingDurationSeconds(durationSeconds);
        if (recordingFailed) {
          setRecordingDurationSeconds(0);
          return;
        }

        const audio = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        audioChunksRef.current = [];
        if (!audio.size) {
          setRecordingDurationSeconds(0);
          setTranscriptionError("No audio was captured. Please record again.");
          return;
        }

        setIsTranscribing(true);
        const abortController = new AbortController();
        audioTranscriptionAbortRef.current = abortController;
        try {
          const transcript = await transcribeAudio(audio, abortController.signal);
          if (
            requestId === audioRecordingRequestRef.current &&
            questionIndex === currentIndex
          ) {
            setUserAnswer(transcript);
          }
        } catch (error) {
          if (requestId === audioRecordingRequestRef.current) {
            setRecordingDurationSeconds(0);
            setTranscriptionError(
              error?.message || "Could not transcribe the recording."
            );
          }
        } finally {
          if (audioTranscriptionAbortRef.current === abortController) {
            audioTranscriptionAbortRef.current = null;
          }
          if (requestId === audioRecordingRequestRef.current) {
            setIsTranscribing(false);
          }
        }
      };

      recorder.start();
      setIsRecording(true);
    } catch (error) {
      stopAudioStream(stream);
      if (requestId === audioRecordingRequestRef.current) {
        setTranscriptionError(
          error?.name === "NotAllowedError"
            ? "Microphone access was denied. Allow microphone access or type your answer instead."
            : error?.message ||
                "Could not start recording. Check that your microphone is available."
        );
      }
    } finally {
      if (requestId === audioRecordingRequestRef.current) {
        audioStartPendingRef.current = false;
        setIsStartingRecording(false);
      }
    }
  }

  useEffect(() => {
    let isCurrentRequest = true;

    async function loadQuestions() {
      audioRecordingRequestRef.current += 1;
      discardAudioRecording();
      setLoading(true);
      setError("");
      setQuestions([]);
      setCurrentIndex(0);
      setTimeLeft(QUESTION_TIME_SECONDS);
      setTimeExpired(false);
      setTimeoutChoice(null);
      setUserAnswer("");
      setSubmittedAnswer("");
      setIsRecording(false);
      setIsStartingRecording(false);
      setIsTranscribing(false);
      setTranscriptionError("");
      setRecordingDurationSeconds(0);
      setSubmittedDeliveryMetrics(null);
      audioStartPendingRef.current = false;
      setEvaluation(null);
      setEvaluationError("");
      setShowReportForm(false);
      setReportReason("inaccurate");
      setReportState("");
      setReportError("");
      setHint("");
      setHintError("");
      setAssessmentStarted(false);
      setAssessmentComplete(false);
      setEmotionSamples([]);
      setAnswerResults([]);
      setSessionSaveState("");
      setSessionSaveError("");
      sessionStartedAtRef.current = null;
      sessionSaveAttemptedRef.current = false;
      timeExpiredRef.current = false;
      submittedRef.current = false;
      evaluationRequestRef.current = false;
      hintRequestRef.current = false;
      deadlineRef.current = null;
      clearInterval(timerRef.current);
      timerRef.current = null;

      try {
        const data = await generateInterviewQuestions(category, topic);
        if (isCurrentRequest) {
          setQuestions(data);
        }
      } catch (requestError) {
        if (isCurrentRequest) {
          setError(
            requestError?.message || "Failed to load practice questions."
          );
        }
      } finally {
        if (isCurrentRequest) {
          setLoading(false);
        }
      }
    }

    loadQuestions();

    return () => {
      isCurrentRequest = false;
      audioRecordingRequestRef.current += 1;
      audioStartPendingRef.current = false;
      discardAudioRecording();
    };
  }, [category, topic, requestNumber]);

  useEffect(
    () => () => {
      audioRecordingRequestRef.current += 1;
      audioStartPendingRef.current = false;
      discardAudioRecording();
    },
    []
  );

  const recordEmotionSample = useCallback((sample) => {
    setEmotionSamples((samples) => [...samples, sample]);
  }, []);

  useEffect(() => {
    if (
      !assessmentStarted ||
      !currentQuestion ||
      loading ||
      timeExpired ||
      submittedAnswer
    ) {
      return undefined;
    }

    const deadline = Date.now() + QUESTION_TIME_SECONDS * 1000;
    deadlineRef.current = deadline;

    timerRef.current = setInterval(() => {
      const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setTimeLeft(remaining);

      if (remaining === 0) {
        clearInterval(timerRef.current);
        timerRef.current = null;
        if (audioRecorderRef.current?.state === "recording") {
          audioRecorderRef.current.stop();
        }
        timeExpiredRef.current = true;
        setTimeExpired(true);
      }
    }, 1000);

    return () => {
      clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [
    assessmentStarted,
    currentQuestion,
    currentIndex,
    loading,
    submittedAnswer,
    timeExpired,
  ]);

  async function requestEvaluation(answer, deliveryMetrics = null) {
    if (evaluationRequestRef.current || !currentQuestion) {
      return;
    }

    evaluationRequestRef.current = true;
    setEvaluationLoading(true);
    setEvaluationError("");

    try {
      const result = await evaluateInterviewAnswer(
        topic,
        currentQuestion.question,
        answer,
        {
          mode: isHrMode ? "hr" : "aptitude",
          referencePoints: currentQuestion.reference_points,
        }
      );
      setEvaluation(result);
      setAnswerResults((results) => [
        ...results.filter(
          (item) => item.questionNumber !== currentIndex + 1
        ),
        {
          questionNumber: currentIndex + 1,
          topic,
          question: currentQuestion.question,
          correctness: result.correctness,
          rubricScores: result.rubricScores,
          strengths: result.strengths,
          areasForImprovement: result.areasForImprovement,
          idealAnswer: result.idealAnswer,
          deliveryMetrics,
        },
      ]);
    } catch (requestError) {
      setEvaluationError(
        requestError?.message || "Failed to evaluate your answer."
      );
    } finally {
      evaluationRequestRef.current = false;
      setEvaluationLoading(false);
    }
  }

  async function handleReportEvaluation() {
    if (!evaluation || !currentQuestion || reportState === "sending") {
      return;
    }
    setReportState("sending");
    setReportError("");
    try {
      await reportEvaluationFeedback(
        isHrMode ? "hr" : "aptitude",
        topic,
        currentQuestion.question,
        evaluation,
        reportReason
      );
      setReportState("sent");
      setShowReportForm(false);
    } catch (requestError) {
      setReportState("");
      setReportError(
        requestError?.message || "Could not submit your feedback report."
      );
    }
  }

  function handleSubmit() {
    if (
      submittedRef.current ||
      timeExpiredRef.current ||
      !currentQuestion ||
      !userAnswer.trim() ||
      isRecording ||
      isTranscribing ||
      isStartingRecording
    ) {
      return;
    }

    if (deadlineRef.current && Date.now() >= deadlineRef.current) {
      timeExpiredRef.current = true;
      setTimeLeft(0);
      setTimeExpired(true);
      return;
    }

    const answer = userAnswer.trim();
    const deliveryMetrics = isHrMode
      ? getDeliveryMetrics(answer, recordingDurationSeconds)
      : null;
    submittedRef.current = true;
    deadlineRef.current = null;
    clearInterval(timerRef.current);
    timerRef.current = null;
    setSubmittedAnswer(answer);
    setSubmittedDeliveryMetrics(deliveryMetrics);
    void requestEvaluation(answer, deliveryMetrics);
  }

  async function handleRequestHint() {
    if (hintRequestRef.current || !currentQuestion || !timeExpired) {
      return;
    }

    hintRequestRef.current = true;
    setTimeoutChoice("hint");
    setHintLoading(true);
    setHintError("");

    try {
      const generatedHint = await generateQuestionHint(
        topic,
        currentQuestion.question
      );
      setHint(generatedHint);
    } catch (requestError) {
      setHintError(requestError?.message || "Failed to generate a hint.");
    } finally {
      hintRequestRef.current = false;
      setHintLoading(false);
    }
  }

  function handleNextQuestion() {
    if (currentIndex >= questions.length - 1) {
      saveAssessmentSummary();
      setAssessmentComplete(true);
      return;
    }

    deadlineRef.current = null;
    clearInterval(timerRef.current);
    timerRef.current = null;
    audioRecordingRequestRef.current += 1;
    audioStartPendingRef.current = false;
    discardAudioRecording();
    timeExpiredRef.current = false;
    submittedRef.current = false;
    evaluationRequestRef.current = false;
    hintRequestRef.current = false;
    setCurrentIndex((index) => index + 1);
    setTimeLeft(QUESTION_TIME_SECONDS);
    setTimeExpired(false);
    setTimeoutChoice(null);
    setUserAnswer("");
    setSubmittedAnswer("");
    setIsRecording(false);
    setIsStartingRecording(false);
    setIsTranscribing(false);
    setTranscriptionError("");
    setRecordingDurationSeconds(0);
    setSubmittedDeliveryMetrics(null);
    setEvaluation(null);
    setEvaluationError("");
    setShowReportForm(false);
    setReportReason("inaccurate");
    setReportState("");
    setReportError("");
    setHint("");
    setHintError("");
  }

  function handleRetryAnswer() {
    deadlineRef.current = null;
    clearInterval(timerRef.current);
    timerRef.current = null;
    audioRecordingRequestRef.current += 1;
    audioStartPendingRef.current = false;
    discardAudioRecording();
    timeExpiredRef.current = false;
    submittedRef.current = false;
    evaluationRequestRef.current = false;
    setTimeLeft(QUESTION_TIME_SECONDS);
    setTimeExpired(false);
    setTimeoutChoice(null);
    setUserAnswer("");
    setSubmittedAnswer("");
    setIsRecording(false);
    setIsStartingRecording(false);
    setIsTranscribing(false);
    setTranscriptionError("");
    setRecordingDurationSeconds(0);
    setSubmittedDeliveryMetrics(null);
    setEvaluation(null);
    setEvaluationError("");
    setShowReportForm(false);
    setReportReason("inaccurate");
    setReportState("");
    setReportError("");
    setHint("");
    setHintError("");
  }

  function formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes.toString().padStart(2, "0")}:${remainingSeconds
      .toString()
      .padStart(2, "0")}`;
  }

  function handleAssessmentStart() {
    sessionStartedAtRef.current = Date.now();
    sessionSaveAttemptedRef.current = false;
    setSessionSaveState("");
    setSessionSaveError("");
    setAssessmentStarted(true);
  }

  const hasSubmitted = Boolean(submittedAnswer);
  const currentDeliveryMetrics =
    isHrMode && userAnswer.trim()
      ? getDeliveryMetrics(userAnswer, recordingDurationSeconds)
      : null;
  const emotionCounts = useMemo(
    () => {
      const counts = Object.fromEntries(
        EMOTION_LABELS.map((emotion) => [emotion, 0])
      );
      emotionSamples.forEach((sample) => {
        if (EMOTION_LABELS.includes(sample.emotion)) {
          counts[sample.emotion] += 1;
        }
      });
      return counts;
    },
    [emotionSamples]
  );
  const emotionSampleCount = EMOTION_LABELS.reduce(
    (total, emotion) => total + emotionCounts[emotion],
    0
  );
  const correctnessCounts = useMemo(
    () =>
      answerResults.reduce(
        (counts, result) => {
          counts[result.correctness] += 1;
          return counts;
        },
        { correct: 0, partially_correct: 0, incorrect: 0 }
      ),
    [answerResults]
  );
  const unansweredCount = Math.max(
    0,
    questions.length -
      correctnessCounts.correct -
      correctnessCounts.partially_correct -
      correctnessCounts.incorrect
  );
  const overallScore = questions.length
    ? Math.round(
        ((correctnessCounts.correct +
          correctnessCounts.partially_correct * 0.5) /
          questions.length) *
          100
      )
    : 0;
  const deliverySummary = useMemo(() => {
    const metrics = answerResults
      .map((result) => result.deliveryMetrics)
      .filter(
        (item) =>
          item &&
          Number.isFinite(item.durationSeconds) &&
          item.durationSeconds > 0
      );
    if (!metrics.length) {
      return null;
    }
    const totalDurationSeconds = metrics.reduce(
      (total, item) => total + item.durationSeconds,
      0
    );
    const totalWords = metrics.reduce(
      (total, item) => total + item.wordCount,
      0
    );
    const totalFillers = metrics.reduce(
      (total, item) => total + item.fillerCount,
      0
    );
    return {
      speakingRateWpm: Math.round(
        (totalWords / totalDurationSeconds) * 60
      ),
      fillerRatePerMinute:
        Math.round((totalFillers / totalDurationSeconds) * 60 * 10) / 10,
    };
  }, [answerResults]);

  function saveAssessmentSummary() {
    if (sessionSaveAttemptedRef.current) return;
    sessionSaveAttemptedRef.current = true;
    setSessionSaveState("saving");
    const durationSeconds = Math.max(
      0,
      Math.round((Date.now() - (sessionStartedAtRef.current || Date.now())) / 1000)
    );
    const deliveryMetrics = answerResults
      .map((result) => result.deliveryMetrics)
      .filter(
        (item) =>
          item &&
          Number.isFinite(item.durationSeconds) &&
          item.durationSeconds > 0
      );
    const totalSpeechSeconds = deliveryMetrics.reduce(
      (total, item) => total + item.durationSeconds,
      0
    );
    const totalSpeechWords = deliveryMetrics.reduce(
      (total, item) => total + item.wordCount,
      0
    );
    const totalFillerWords = deliveryMetrics.reduce(
      (total, item) => total + item.fillerCount,
      0
    );
    const speakingRateWpm = totalSpeechSeconds
      ? Math.round((totalSpeechWords / totalSpeechSeconds) * 60)
      : null;
    const fillerRatePerMinute = totalSpeechSeconds
      ? Math.round((totalFillerWords / totalSpeechSeconds) * 60 * 10) / 10
      : null;
    savePracticeSession({
      client_session_id: crypto.randomUUID(),
      mode: isHrMode ? "hr" : "aptitude",
      topic,
      duration_seconds: durationSeconds,
      score_percent: overallScore,
      topic_scores: [{ topic, score_percent: overallScore }],
      ...(isHrMode &&
      speakingRateWpm !== null &&
      speakingRateWpm <= 500
        ? { speaking_rate_wpm: speakingRateWpm }
        : {}),
      ...(isHrMode &&
      fillerRatePerMinute !== null &&
      fillerRatePerMinute <= 300
        ? { filler_rate_per_minute: fillerRatePerMinute }
        : {}),
      feedback_summary: {
        correct: correctnessCounts.correct,
        partially_correct: correctnessCounts.partially_correct,
        incorrect: correctnessCounts.incorrect,
        unanswered: unansweredCount,
        attempted:
          correctnessCounts.correct +
          correctnessCounts.partially_correct +
          correctnessCounts.incorrect,
        evaluations: answerResults.map((item) => ({
          topic: item.topic,
          question: item.question,
          correctness: item.correctness,
          strengths: item.strengths,
          areas_for_improvement: item.areasForImprovement,
          ideal_answer: item.idealAnswer,
          rubric_scores: item.rubricScores,
        })),
      },
    })
      .then(() => setSessionSaveState("saved"))
      .catch((saveError) => {
        setSessionSaveState("failed");
        setSessionSaveError(saveError.message);
      });
  }
  const dominantEmotion = EMOTION_LABELS.reduce(
    (dominant, emotion) =>
      emotionCounts[emotion] > emotionCounts[dominant] ? emotion : dominant,
    EMOTION_LABELS[0]
  );
  const dominantEmotionPercent = emotionSampleCount
    ? Math.round(
        (emotionCounts[dominantEmotion] / emotionSampleCount) * 100
      )
    : 0;

  return (
    <div className="interview-page">
      <AuthenticatedPageHeader
        backLabel={isHrMode ? "Dashboard" : "Back to Topics"}
        onBack={() => navigate(isHrMode ? "/dashboard" : "/aptitude")}
      />

      <main className="interview-container">
        <div className="topic-header">
          <span className="category-pill">{category}</span>
          <h1>{topic}</h1>
        </div>

        {loading && (
          <div className="loader-box" role="status" aria-live="polite">
            <div className="spinner"></div>
            <p>
              Generating questions for <strong>{topic}</strong>...
            </p>
          </div>
        )}

        {!loading && error && (
          <div className="error-box" role="alert">
            <p>{error}</p>
            <button
              className="action-btn retry-btn"
              onClick={() => setRequestNumber((number) => number + 1)}
              type="button"
            >
              Try Again
            </button>
          </div>
        )}

        {!loading &&
          !error &&
          currentQuestion &&
          !assessmentComplete && (
            <>
              <EmotionTracker
                assessmentStarted={assessmentStarted}
                assessmentComplete={assessmentComplete}
                isSampling={
                  assessmentStarted &&
                  !assessmentComplete
                }
                questionNumber={currentIndex + 1}
                hasSubmitted={hasSubmitted}
                timeExpired={timeExpired}
                sampleCount={emotionSamples.length}
                onAssessmentStart={handleAssessmentStart}
                onEmotionSample={recordEmotionSample}
              />

              {assessmentStarted && (
                <section
                  className="interview-card"
                  aria-labelledby="question-text"
                >
                <div className="interview-card-header">
                  <span className="question-count">
                    Question {currentIndex + 1} of {questions.length}
                  </span>
                  <div
                    className={`timer-badge ${
                      timeLeft < 30 ? "warning" : ""
                    }`}
                    aria-label={`Time remaining: ${formatTime(timeLeft)}`}
                  >
                    {formatTime(timeLeft)}
                  </div>
                </div>

                <h2 className="question-text" id="question-text">
                  {currentQuestion.question}
                </h2>

                {isHrMode ? (
                  <div className="hr-voice-answer">
                    <div className="hr-voice-controls">
                      <p>
                        Record your answer, then review the transcript before
                        submitting it for feedback.
                      </p>
                      <button
                        className={`action-btn submit-btn hr-record-button ${
                          isRecording ? "is-recording" : ""
                        }`}
                        onClick={
                          isRecording ? stopRecording : startHrRecording
                        }
                        disabled={
                          hasSubmitted ||
                          timeExpired ||
                          isStartingRecording ||
                          isTranscribing
                        }
                        type="button"
                      >
                        {isRecording
                          ? "Stop recording"
                          : isStartingRecording
                            ? "Starting microphone..."
                            : "Record answer"}
                      </button>
                      {isRecording && (
                        <p className="hr-voice-status" role="status">
                          Recording… Select “Stop recording” when you finish.
                        </p>
                      )}
                      {isTranscribing && (
                        <p className="hr-voice-status" role="status">
                          Transcribing your answer…
                        </p>
                      )}
                      {transcriptionError && (
                        <p className="hr-voice-error" role="alert">
                          {transcriptionError} You can type your answer below.
                        </p>
                      )}
                    </div>
                    <textarea
                      className="answer-input"
                      placeholder="Your transcript will appear here. You can edit it or type your answer."
                      value={userAnswer}
                      onChange={(event) => setUserAnswer(event.target.value)}
                      disabled={
                        hasSubmitted ||
                        timeExpired ||
                        isRecording ||
                        isTranscribing ||
                        isStartingRecording
                      }
                      rows={6}
                      aria-label="Review or edit your answer transcript"
                    />
                    {recordingDurationSeconds > 0 && userAnswer.trim() && (
                      <p className="hr-delivery-estimate">
                        {currentDeliveryMetrics
                          ? `Estimated speaking pace: ${currentDeliveryMetrics.speakingRateWpm} words per minute and ${currentDeliveryMetrics.fillerRatePerMinute} recognized filler words per minute.`
                          : "The recording was too short to estimate speaking pace."}{" "}
                        These estimates use the transcript and recording time.
                      </p>
                    )}
                  </div>
                ) : (
                  <textarea
                    className="answer-input"
                    placeholder="Type your explanation or final answer here..."
                    value={userAnswer}
                    onChange={(event) => setUserAnswer(event.target.value)}
                    disabled={hasSubmitted || timeExpired}
                    rows={6}
                    aria-label="Your answer"
                  />
                )}

                {!hasSubmitted && !timeExpired && (
                  <button
                    className="action-btn submit-btn"
                    onClick={handleSubmit}
                    disabled={
                      !userAnswer.trim() ||
                      isRecording ||
                      isStartingRecording ||
                      isTranscribing
                    }
                    type="button"
                  >
                    {isHrMode ? "Submit Transcript for Feedback" : "Submit Answer"}
                  </button>
                )}

                {evaluationLoading && (
                  <div
                    className="inline-status"
                    role="status"
                    aria-live="polite"
                  >
                    <div className="spinner"></div>
                    <p>Groq is evaluating your answer...</p>
                  </div>
                )}

                {evaluationError && (
                  <div className="error-box" role="alert">
                    <p>{evaluationError}</p>
                    <button
                      className="action-btn retry-btn"
                      onClick={() =>
                        void requestEvaluation(
                          submittedAnswer,
                          submittedDeliveryMetrics
                        )
                      }
                      disabled={evaluationLoading}
                      type="button"
                    >
                      Retry Evaluation
                    </button>
                  </div>
                )}

                {evaluation && (
                  <section className="evaluation-panel" aria-live="polite">
                    <p className="ai-feedback-disclaimer">
                      AI-generated practice feedback can be inaccurate. Use it
                      as guidance, not a definitive judgment.
                      {isHrMode
                        ? " HR scores reflect relevance, examples, and structure—not one objectively correct answer."
                        : " Reference points are AI-generated and may also contain mistakes."}
                    </p>
                    <div
                      className={`verdict verdict-${evaluation.correctness}`}
                      role="status"
                    >
                      {isHrMode
                        ? {
                            correct: "Strong response",
                            partially_correct: "Developing response",
                            incorrect: "Needs a stronger response",
                          }[evaluation.correctness]
                        : evaluation.correctness === "partially_correct"
                          ? "Partially correct"
                          : evaluation.correctness.charAt(0).toUpperCase() +
                            evaluation.correctness.slice(1)}
                    </div>

                    <div className="feedback-section rubric-scores">
                      <h3>Scoring rubric (0–5)</h3>
                      <ul>
                        {evaluation.rubricScores.map((item) => (
                          <li key={item.criterion}>
                            <strong>
                              {item.criterion.charAt(0).toUpperCase() +
                                item.criterion.slice(1)}
                              : {item.score}/5
                            </strong>
                            <span>{item.evidence}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="feedback-section">
                      <h3>What you did well</h3>
                      <ul>
                        {evaluation.strengths.map((strength, index) => (
                          <li key={`${index}-${strength}`}>{strength}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="feedback-section">
                      <h3>Areas to improve</h3>
                      <ul>
                        {evaluation.areasForImprovement.map((area, index) => (
                          <li key={`${index}-${area}`}>{area}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="ideal-answer">
                      <h3>Example answer</h3>
                      <p>{evaluation.idealAnswer}</p>
                    </div>

                    <div className="evaluation-report">
                      {reportState === "sent" ? (
                        <p role="status">Thanks. Your report was submitted.</p>
                      ) : (
                        <>
                          {!showReportForm && (
                            <button
                              className="evaluation-report-toggle"
                              onClick={() => setShowReportForm(true)}
                              type="button"
                            >
                              Report inaccurate feedback
                            </button>
                          )}
                          {showReportForm && (
                            <div className="evaluation-report-form">
                              <p>
                                We’ll save this question and its rubric scores
                                to review the issue. Your answer, transcript,
                                audio, and free-text feedback are not included.
                              </p>
                              <label>
                                What was wrong?
                                <select
                                  value={reportReason}
                                  onChange={(event) =>
                                    setReportReason(event.target.value)
                                  }
                                  disabled={reportState === "sending"}
                                >
                                  <option value="inaccurate">
                                    Incorrect or misleading
                                  </option>
                                  <option value="unfair">
                                    Unfair or irrelevant
                                  </option>
                                  <option value="other">Other issue</option>
                                </select>
                              </label>
                              {reportError && (
                                <p className="evaluation-report-error" role="alert">
                                  {reportError}
                                </p>
                              )}
                              <div className="evaluation-report-actions">
                                <button
                                  className="evaluation-report-submit"
                                  onClick={() => void handleReportEvaluation()}
                                  disabled={reportState === "sending"}
                                  type="button"
                                >
                                  {reportState === "sending"
                                    ? "Sending..."
                                    : "Submit report"}
                                </button>
                                <button
                                  className="evaluation-report-cancel"
                                  onClick={() => {
                                    setShowReportForm(false);
                                    setReportError("");
                                  }}
                                  disabled={reportState === "sending"}
                                  type="button"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <button
                      className="action-btn next-btn"
                      onClick={handleNextQuestion}
                      type="button"
                    >
                      {currentIndex < questions.length - 1
                        ? "Next Question →"
                        : "Finish Practice"}
                    </button>
                  </section>
                )}

                {timeExpired && (
                  <section className="timeout-panel" aria-live="polite">
                    <h3>
                      Time&apos;s up! Would you like a hint to help you approach
                      this question?
                    </h3>

                    {timeoutChoice === null && (
                      <div className="timeout-actions">
                        <button
                          className="action-btn next-btn"
                          onClick={() => void handleRequestHint()}
                          type="button"
                        >
                          Yes, Show Me a Hint
                        </button>
                        <button
                          className="action-btn skip-btn"
                          onClick={() => setTimeoutChoice("skip")}
                          type="button"
                        >
                          No, Skip Hint
                        </button>
                      </div>
                    )}

                    {hintLoading && (
                      <div className="inline-status" role="status">
                        <div className="spinner"></div>
                        <p>Generating a hint...</p>
                      </div>
                    )}

                    {hintError && (
                      <div className="error-box" role="alert">
                        <p>{hintError}</p>
                        <div className="timeout-actions">
                          <button
                            className="action-btn next-btn"
                            onClick={() => void handleRequestHint()}
                            disabled={hintLoading}
                            type="button"
                          >
                            Retry Hint
                          </button>
                          <button
                            className="action-btn skip-btn"
                            onClick={() => {
                              setTimeoutChoice("skip");
                              setHintError("");
                            }}
                            type="button"
                          >
                            No, Skip Hint
                          </button>
                        </div>
                      </div>
                    )}

                    {hint && (
                      <div className="hint-box">
                        <strong>Hint</strong>
                        <p>{hint}</p>
                      </div>
                    )}

                    {timeoutChoice === "skip" && (
                      <p className="skip-confirmation">
                        You chose to continue without a hint.
                      </p>
                    )}

                    {hint && (
                      <div className="timeout-actions">
                        <button
                          className="action-btn next-btn"
                          onClick={handleRetryAnswer}
                          type="button"
                        >
                          Try Answering Again
                        </button>
                        <button
                          className="action-btn skip-btn"
                          onClick={handleNextQuestion}
                          type="button"
                        >
                          {currentIndex < questions.length - 1
                            ? "Skip to Next Question"
                            : "Finish Practice"}
                        </button>
                      </div>
                    )}

                    {timeoutChoice === "skip" && (
                      <button
                        className="action-btn next-btn"
                        onClick={handleNextQuestion}
                        type="button"
                      >
                        {currentIndex < questions.length - 1
                          ? "Next Question →"
                          : "Finish Practice"}
                      </button>
                    )}
                  </section>
                )}
                </section>
              )}
            </>
          )}

        {assessmentComplete && (
          <section className="emotion-summary">
            <h2>Assessment complete</h2>
            <div className="performance-score">
              <div className="score-value" aria-label={`Score: ${overallScore} out of 100`}>
                <strong>{overallScore}</strong>
                <span>/100</span>
              </div>
              <div>
                <h3>Overall performance</h3>
                <p>
                  {isHrMode
                    ? "Based on the relevance, detail, and structure of your evaluated interview responses. Strong responses earn full credit; developing responses earn half credit."
                    : "Based on your evaluated answers. Correct answers earn full credit; partially correct answers earn half credit."}
                </p>
              </div>
            </div>
            {isHrMode && deliverySummary && (
              <section className="hr-delivery-summary">
                <h3>Speaking delivery estimate</h3>
                <div className="hr-delivery-stats">
                  <p>
                    <strong>{deliverySummary.speakingRateWpm}</strong>
                    <span>estimated words per minute</span>
                  </p>
                  <p>
                    <strong>{deliverySummary.fillerRatePerMinute}</strong>
                    <span>recognized filler words per minute</span>
                  </p>
                </div>
                <p>
                  These are rough estimates from transcript length and
                  recording time, not an assessment of vocal tone, confidence,
                  pronunciation, or emotion. Transcription may miss filler
                  words.
                </p>
              </section>
            )}
            {sessionSaveState === "saving" && (
              <p role="status">Saving your practice summary…</p>
            )}
            {sessionSaveState === "saved" && (
              <p role="status">Your session summary was saved to your progress.</p>
            )}
            {sessionSaveState === "failed" && (
              <p className="error-box" role="alert">
                Your practice summary could not be saved: {sessionSaveError}
              </p>
            )}
            <div className="performance-breakdown">
              <div className="performance-stat">
                <strong>{correctnessCounts.correct}</strong>
                <span>{isHrMode ? "Strong responses" : "Correct"}</span>
              </div>
              <div className="performance-stat">
                <strong>{correctnessCounts.partially_correct}</strong>
                <span>{isHrMode ? "Developing responses" : "Partially correct"}</span>
              </div>
              <div className="performance-stat">
                <strong>{correctnessCounts.incorrect}</strong>
                <span>{isHrMode ? "Needs improvement" : "Incorrect"}</span>
              </div>
              <div className="performance-stat">
                <strong>{unansweredCount}</strong>
                <span>Unanswered</span>
              </div>
            </div>
            {emotionSampleCount === 0 && (
              <p>
                No emotion samples recorded. Camera images are not saved.
              </p>
            )}

            {emotionSampleCount > 0 && (
              <>
                <p className="dominant-emotion">
                  {emotionSampleCount}{" "}
                  {emotionSampleCount === 1 ? "sample" : "samples"} · Most
                  common:{" "}
                  <strong>{dominantEmotion}</strong> ({dominantEmotionPercent}%).
                </p>
                <p>
                  Estimates only—not a measure of mood or ability. Images are
                  not saved.
                </p>

                <div className="emotion-counts">
                  {EMOTION_LABELS.map((emotion) => (
                    <div className="emotion-count" key={emotion}>
                      <span>{emotion}</span>
                      <strong>{emotionCounts[emotion] || 0}</strong>
                    </div>
                  ))}
                </div>

                <details>
                  <summary>View timestamped emotion samples</summary>
                  <ol className="emotion-timeline">
                    {emotionSamples.map((sample, index) => (
                      <li key={`${sample.timestamp}-${index}`}>
                        Question {sample.questionNumber} —{" "}
                        <strong>{sample.emotion}</strong> —{" "}
                        <time dateTime={sample.timestamp}>
                          {new Date(sample.timestamp).toLocaleTimeString()}
                        </time>
                      </li>
                    ))}
                  </ol>
                </details>
              </>
            )}

            <button
              className="action-btn next-btn"
              onClick={() => navigate(isHrMode ? "/dashboard" : "/aptitude")}
              type="button"
            >
              {isHrMode ? "Back to Dashboard" : "Back to Aptitude Topics"}
            </button>
          </section>
        )}

        {!loading && !error && questions.length === 0 && (
          <div className="error-box" role="alert">
            <p>No questions were generated. Please try again.</p>
            <button
              className="action-btn retry-btn"
              onClick={() => setRequestNumber((number) => number + 1)}
              type="button"
            >
              Try Again
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
