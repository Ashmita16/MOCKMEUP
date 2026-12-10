import React, { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../../auth/useAuth";
import AuthenticatedPageHeader from "../../AuthenticatedPageHeader";
import EmotionTracker from "../Interview/EmotionTracker";
import {
  evaluateInterviewAnswer,
  generateTechnicalMcqQuestions,
  generateTechnicalVerbalQuestions,
  reportEvaluationFeedback,
  TECHNICAL_TOPICS,
} from "../../../services/groqService";
import { transcribeAudio } from "../../../services/audioService";
import "./Technical.css";

export default function Technical() {
  const location = useLocation();
  const navigate = useNavigate();
  const { savePracticeSession } = useAuth();
  const requestedTopic = location.state?.topic || "";
  const [focusTopic, setFocusTopic] = useState(requestedTopic);
  const [section, setSection] = useState(requestedTopic ? "mcq" : null);
  const [questions, setQuestions] = useState([]);
  const [questionsLoading, setQuestionsLoading] = useState(false);
  const [questionsError, setQuestionsError] = useState("");
  const [assessmentStarted, setAssessmentStarted] = useState(false);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState({});
  const [recordings, setRecordings] = useState([]);
  const [recordedCount, setRecordedCount] = useState(0);
  const [transcripts, setTranscripts] = useState({});
  const [transcriptionLoading, setTranscriptionLoading] = useState(false);
  const [transcriptionError, setTranscriptionError] = useState("");
  const [evaluations, setEvaluations] = useState({});
  const [evaluationLoading, setEvaluationLoading] = useState(false);
  const [evaluationError, setEvaluationError] = useState("");
  const [reportReason, setReportReason] = useState("inaccurate");
  const [reportState, setReportState] = useState("");
  const [reportError, setReportError] = useState("");
  const [emotionSamples, setEmotionSamples] = useState([]);
  const [sectionComplete, setSectionComplete] = useState(false);
  const [isMcqRetake, setIsMcqRetake] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isRequestingRecording, setIsRequestingRecording] = useState(false);
  const [recordingError, setRecordingError] = useState("");
  const [playbackUrl, setPlaybackUrl] = useState("");
  const [sessionSaveState, setSessionSaveState] = useState("");
  const [sessionSaveError, setSessionSaveError] = useState("");
  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const recordingChunksRef = useRef([]);
  const playbackUrlRef = useRef("");
  const recordingRequestRef = useRef(0);
  const questionRequestRef = useRef(0);
  const previousMcqQuestionsRef = useRef([]);
  const isMountedRef = useRef(false);
  const sessionStartedAtRef = useRef(null);
  const sessionSaveAttemptedRef = useRef(false);
  const transcriptionAbortRef = useRef(null);

  const selectedAnswer = answers[questionIndex];
  const currentQuestion = questions[questionIndex];
  const currentTranscript = transcripts[questionIndex] || "";
  const currentEvaluation = evaluations[questionIndex];
  const recordEmotionSample = useCallback((sample) => {
    setEmotionSamples((samples) => [...samples, sample]);
  }, []);

  function clearPlaybackUrl() {
    if (playbackUrlRef.current) {
      URL.revokeObjectURL(playbackUrlRef.current);
      playbackUrlRef.current = "";
    }
    setPlaybackUrl("");
  }

  function loadPlayback(recording) {
    clearPlaybackUrl();
    const url = URL.createObjectURL(recording);
    playbackUrlRef.current = url;
    setPlaybackUrl(url);
  }

  useEffect(
    () => {
      isMountedRef.current = true;
      return () => {
        isMountedRef.current = false;
        recordingRequestRef.current += 1;
        questionRequestRef.current += 1;
        transcriptionAbortRef.current?.abort();
        if (recorderRef.current?.state === "recording") {
          recorderRef.current.stop();
        }
        streamRef.current?.getTracks().forEach((track) => track.stop());
        if (playbackUrlRef.current) {
          URL.revokeObjectURL(playbackUrlRef.current);
        }
      };
    },
    []
  );

  function chooseSection(nextSection) {
    clearPlaybackUrl();
    setFocusTopic("");
    previousMcqQuestionsRef.current = [];
    setIsMcqRetake(false);
    setSection(nextSection);
    setQuestions([]);
    setQuestionsError("");
    setQuestionsLoading(false);
    setAssessmentStarted(false);
    setQuestionIndex(0);
    setAnswers({});
    setRecordings([]);
    setRecordedCount(0);
    setTranscripts({});
    setTranscriptionLoading(false);
    setTranscriptionError("");
    setEvaluations({});
    setEvaluationLoading(false);
    setEvaluationError("");
    setReportState("");
    setReportError("");
    setEmotionSamples([]);
    setSectionComplete(false);
    setRecordingError("");
    sessionStartedAtRef.current = null;
    sessionSaveAttemptedRef.current = false;
    setSessionSaveState("");
    setSessionSaveError("");
  }

  function returnToSections() {
    questionRequestRef.current += 1;
    clearPlaybackUrl();
    previousMcqQuestionsRef.current = [];
    setIsMcqRetake(false);
    setSection(null);
    setFocusTopic("");
    setQuestions([]);
    setQuestionsError("");
    setQuestionsLoading(false);
    setAssessmentStarted(false);
    setQuestionIndex(0);
    setAnswers({});
    setRecordings([]);
    setRecordedCount(0);
    setTranscripts({});
    setTranscriptionLoading(false);
    setTranscriptionError("");
    setEvaluations({});
    setEvaluationLoading(false);
    setEvaluationError("");
    setReportState("");
    setReportError("");
    setEmotionSamples([]);
    setSectionComplete(false);
    setRecordingError("");
    sessionStartedAtRef.current = null;
    sessionSaveAttemptedRef.current = false;
    setSessionSaveState("");
    setSessionSaveError("");
  }

  async function loadSectionQuestions(targetSection, previousQuestions = []) {
    const requestId = questionRequestRef.current + 1;
    questionRequestRef.current = requestId;
    setQuestionsLoading(true);
    setQuestionsError("");

    try {
      const generatedSet =
        targetSection === "mcq"
          ? await generateTechnicalMcqQuestions(previousQuestions)
          : await generateTechnicalVerbalQuestions();
      const generatedQuestions =
        targetSection === "mcq" && focusTopic
          ? generatedSet.filter((question) => question.topic === focusTopic)
          : generatedSet;
      if (targetSection === "mcq" && focusTopic && !generatedQuestions.length) {
        throw new Error(`No technical questions were generated for ${focusTopic}.`);
      }
      if (questionRequestRef.current === requestId) {
        setQuestions(generatedQuestions);
        if (targetSection === "mcq") {
          previousMcqQuestionsRef.current = [
            ...previousMcqQuestionsRef.current,
            generatedQuestions,
          ];
        }
      }
    } catch (error) {
      if (questionRequestRef.current === requestId) {
        setQuestionsError(
          error?.message || "Could not generate technical questions."
        );
        setAssessmentStarted(false);
      }
    } finally {
      if (questionRequestRef.current === requestId) {
        setQuestionsLoading(false);
      }
    }
  }

  function handleAssessmentStart() {
    sessionStartedAtRef.current = Date.now();
    sessionSaveAttemptedRef.current = false;
    setSessionSaveState("");
    setSessionSaveError("");
    setAssessmentStarted(true);
    setQuestions([]);
    setQuestionIndex(0);
    setAnswers({});
    setRecordings([]);
    setTranscripts({});
    setEvaluations({});
    setTranscriptionError("");
    setEvaluationError("");
    setReportState("");
    setReportError("");
    setRecordedCount(0);
    setEmotionSamples([]);
    setSectionComplete(false);
    setRecordingError("");
    const previousQuestions =
      section === "mcq"
        ? previousMcqQuestionsRef.current.flatMap((attempt) =>
            attempt.map((question) => question.question)
          )
        : [];
    void loadSectionQuestions(section, previousQuestions);
  }

  function prepareMcqRetake() {
    clearPlaybackUrl();
    setIsMcqRetake(true);
    setAssessmentStarted(false);
    setQuestionIndex(0);
    setAnswers({});
    setEmotionSamples([]);
    setSectionComplete(false);
    setQuestions([]);
    setQuestionsError("");
  }

  async function startRecording() {
    if (
      isRecording ||
      isRequestingRecording ||
      transcriptionLoading ||
      evaluationLoading ||
      reportState === "sending"
    ) {
      return;
    }

    setRecordingError("");
    setTranscriptionError("");
    setEvaluationError("");
    setReportState("");
    setReportError("");
    setTranscripts((current) => {
      const next = { ...current };
      delete next[questionIndex];
      return next;
    });
    setEvaluations((current) => {
      const next = { ...current };
      delete next[questionIndex];
      return next;
    });

    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setRecordingError(
        "Audio recording is not supported in this browser. Try a recent version of Chrome or Edge."
      );
      return;
    }

    const requestId = recordingRequestRef.current + 1;
    recordingRequestRef.current = requestId;
    setIsRequestingRecording(true);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (recordingRequestRef.current !== requestId) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      streamRef.current = stream;
      clearPlaybackUrl();
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      recordingChunksRef.current = [];

      recorder.addEventListener("dataavailable", (event) => {
        if (event.data.size > 0) {
          recordingChunksRef.current.push(event.data);
        }
      });

      recorder.addEventListener(
        "stop",
        () => {
          const audio = new Blob(recordingChunksRef.current, {
            type: recorder.mimeType || "audio/webm",
          });
          if (audio.size > 0 && isMountedRef.current) {
            loadPlayback(audio);
            setRecordings((current) => {
              const next = [...current];
              next[questionIndex] = audio;
              return next;
            });
          } else if (isMountedRef.current) {
            setRecordingError("No audio was captured. Please try again.");
          }
          stream.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          recorderRef.current = null;
          if (isMountedRef.current) {
            setIsRecording(false);
          }
        },
        { once: true }
      );
      recorder.addEventListener("error", () => {
        if (isMountedRef.current) {
          setRecordingError("Recording was interrupted. Please try again.");
        }
        if (recorder.state === "recording") {
          recorder.stop();
        }
      });

      recorder.start();
      setIsRecording(true);
    } catch (error) {
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
      recorderRef.current = null;
      if (recordingRequestRef.current === requestId) {
        setRecordingError(
          error?.name === "NotAllowedError"
            ? "Microphone access was not granted."
            : "Could not start recording. Check that your microphone is available."
        );
      }
    } finally {
      if (recordingRequestRef.current === requestId) {
        setIsRequestingRecording(false);
      }
    }
  }

  function goToQuestion(nextIndex) {
    clearPlaybackUrl();
    setQuestionIndex(nextIndex);
    setTranscriptionError("");
    setEvaluationError("");
    setReportState("");
    setReportError("");
    setReportReason("inaccurate");
    if (recordings[nextIndex]) {
      loadPlayback(recordings[nextIndex]);
    }
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") {
      recorderRef.current.stop();
    }
  }

  async function transcribeCurrentRecording() {
    const audio = recordings[questionIndex];
    if (!audio || transcriptionLoading || !currentQuestion) {
      return;
    }

    setTranscriptionLoading(true);
    setTranscriptionError("");
    setEvaluationError("");
    const controller = new AbortController();
    transcriptionAbortRef.current = controller;
    try {
      const transcript = await transcribeAudio(audio, controller.signal);
      if (isMountedRef.current) {
        setTranscripts((current) => ({
          ...current,
          [questionIndex]: transcript,
        }));
      }
    } catch (error) {
      if (error?.name !== "AbortError" && isMountedRef.current) {
        setTranscriptionError(
          error?.message || "Could not transcribe the recording."
        );
      }
    } finally {
      if (transcriptionAbortRef.current === controller) {
        transcriptionAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setTranscriptionLoading(false);
      }
    }
  }

  async function evaluateCurrentTranscript() {
    if (!currentQuestion || !currentTranscript.trim() || evaluationLoading) {
      return;
    }
    setEvaluationLoading(true);
    setEvaluationError("");
    setReportState("");
    setReportError("");
    try {
      const result = await evaluateInterviewAnswer(
        currentQuestion.topic,
        currentQuestion.question,
        currentTranscript.trim(),
        {
          mode: "technical",
          referencePoints: currentQuestion.referencePoints,
        }
      );
      setEvaluations((current) => ({
        ...current,
        [questionIndex]: result,
      }));
    } catch (error) {
      setEvaluationError(
        error?.message || "Could not evaluate this technical answer."
      );
    } finally {
      setEvaluationLoading(false);
    }
  }

  async function reportCurrentEvaluation() {
    if (!currentEvaluation || reportState === "sending" || !currentQuestion) {
      return;
    }
    setReportState("sending");
    setReportError("");
    try {
      await reportEvaluationFeedback(
        "technical",
        currentQuestion.topic,
        currentQuestion.question,
        currentEvaluation,
        reportReason
      );
      setReportState("sent");
    } catch (error) {
      setReportState("");
      setReportError(
        error?.message || "Could not submit your feedback report."
      );
    }
  }

  function finishSection() {
    clearPlaybackUrl();
    if (section === "verbal") {
      setRecordedCount(recordings.filter(Boolean).length);
      setRecordings([]);
      setTranscripts({});
    }
    saveSectionSummary();
    setSectionComplete(true);
  }

  const correctCount = questions.reduce(
    (total, question, index) =>
      total + (answers[index] === question.answerIndex ? 1 : 0),
    0
  );
  const scorePercentage = questions.length
    ? Math.round((correctCount / questions.length) * 100)
    : 0;
  const verbalResults = questions.flatMap((question, index) => {
    const result = evaluations[index];
    return result
      ? [
          {
            topic: question.topic,
            question: question.question,
            ...result,
          },
        ]
      : [];
  });
  const verbalCounts = verbalResults.reduce(
    (counts, result) => {
      counts[result.correctness] += 1;
      return counts;
    },
    { correct: 0, partially_correct: 0, incorrect: 0 }
  );
  const verbalScorePercentage = verbalResults.length
    ? Math.round(
        ((verbalCounts.correct + verbalCounts.partially_correct * 0.5) /
          verbalResults.length) *
          100
      )
    : null;
  const improvementTopics = [
    ...new Set(
      questions
        .filter((question, index) => answers[index] !== question.answerIndex)
        .map((question) => question.topic)
    ),
  ];
  const emotionCounts = emotionSamples.reduce((counts, sample) => {
    counts[sample.emotion] = (counts[sample.emotion] || 0) + 1;
    return counts;
  }, {});
  const dominantEmotion = Object.entries(emotionCounts).reduce(
    (dominant, entry) => (entry[1] > dominant[1] ? entry : dominant),
    ["", 0]
  );

  function saveSectionSummary() {
    if (sessionSaveAttemptedRef.current) return;
    sessionSaveAttemptedRef.current = true;
    setSessionSaveState("saving");
    const topic = focusTopic || `Technical ${section === "mcq" ? "MCQ" : "Verbal"}`;
    const topicScores =
      section === "mcq"
        ? questions.flatMap((question, index) =>
            answers[index] === undefined
              ? []
              : [{
            topic: question.topic,
            score_percent:
              answers[index] === question.answerIndex ? 100 : 0,
                }]
          )
        : verbalResults.map((result) => ({
            topic: result.topic,
            score_percent:
              result.correctness === "correct"
                ? 100
                : result.correctness === "partially_correct"
                  ? 50
                  : 0,
          }));
    const attemptedCount = Object.keys(answers).length;
    const verbalAttemptedCount = verbalResults.length;
    const unansweredCount = Math.max(
      0,
      questions.length -
        (section === "mcq" ? attemptedCount : verbalAttemptedCount)
    );
    const verbalFeedbackSummary = verbalResults.length
      ? {
          correct: verbalCounts.correct,
          partially_correct: verbalCounts.partially_correct,
          incorrect: verbalCounts.incorrect,
          unanswered: unansweredCount,
          attempted: verbalAttemptedCount,
          evaluations: verbalResults.map((item) => ({
            topic: item.topic,
            question: item.question,
            correctness: item.correctness,
            strengths: item.strengths,
            areas_for_improvement: item.areasForImprovement,
            ideal_answer: item.idealAnswer,
            rubric_scores: item.rubricScores,
          })),
        }
      : null;
    savePracticeSession({
      client_session_id: crypto.randomUUID(),
      mode: "technical",
      topic,
      duration_seconds: Math.max(
        0,
        Math.round(
          (Date.now() - (sessionStartedAtRef.current || Date.now())) / 1000
        )
      ),
      score_percent:
        section === "mcq" ? scorePercentage : verbalScorePercentage,
      topic_scores: topicScores,
      feedback_summary:
        section === "mcq"
          ? {
              correct: correctCount,
              partially_correct: 0,
              incorrect: Math.max(0, attemptedCount - correctCount),
              unanswered: unansweredCount,
              attempted: attemptedCount,
              evaluations: questions.flatMap((question, index) =>
                answers[index] === undefined
                  ? []
                  : [
                      {
                        topic: question.topic,
                        question: question.question,
                        correctness:
                          answers[index] === question.answerIndex
                            ? "correct"
                            : "incorrect",
                        strengths:
                          answers[index] === question.answerIndex
                            ? ["Selected the correct option."]
                            : [],
                        areas_for_improvement:
                          answers[index] === question.answerIndex
                            ? []
                            : ["Review this topic and the correct option."],
                        ideal_answer:
                          question.options[question.answerIndex],
                      },
                    ]
              ),
            }
          : verbalFeedbackSummary,
    })
      .then(() => setSessionSaveState("saved"))
      .catch((saveError) => {
        setSessionSaveState("failed");
        setSessionSaveError(saveError.message);
      });
  }

  return (
    <div className="technical-page">
      <AuthenticatedPageHeader
        backLabel="Dashboard"
        onBack={() => navigate("/dashboard")}
        rightAction={
          section &&
          !sectionComplete && (
            <button
              disabled={
                isRecording ||
                isRequestingRecording ||
                transcriptionLoading ||
                evaluationLoading ||
                reportState === "sending"
              }
              onClick={returnToSections}
              type="button"
            >
              Sections
            </button>
          )
        }
      />

      <main className="technical-main">
        {!section && (
          <>
            <div className="technical-intro">
              <span className="technical-eyebrow">TECHNICAL INTERVIEW</span>
              <h1>Choose a practice section</h1>
              <p>
                Each section covers all {TECHNICAL_TOPICS.length} technical
                topics.
              </p>
            </div>
            <div className="technical-sections">
              <button
                className="technical-section-card"
                onClick={() => chooseSection("mcq")}
                type="button"
              >
                <span className="technical-card-icon" aria-hidden="true">
                  A/B
                </span>
                <span className="technical-card-title">MCQ</span>
                <span className="technical-card-copy">
                  Answer one MCQ from each topic and see your score.
                </span>
                <span className="technical-card-action">Start MCQ &rarr;</span>
              </button>
              <button
                className="technical-section-card"
                onClick={() => chooseSection("verbal")}
                type="button"
              >
                <span className="technical-card-icon" aria-hidden="true">
                  &#9835;
                </span>
                <span className="technical-card-title">Verbal</span>
                <span className="technical-card-copy">
                  Record, review a transcript, and get rubric feedback for each
                  technical response.
                </span>
                <span className="technical-card-action">
                  Start Verbal &rarr;
                </span>
              </button>
            </div>
          </>
        )}

        {section && sectionComplete && (
          <section className="technical-result">
            <span className="technical-eyebrow">SECTION COMPLETE</span>
            <h1>{section === "mcq" ? "MCQ results" : "Verbal practice complete"}</h1>
            {sessionSaveState === "saving" && (
              <p role="status">Saving your practice summary…</p>
            )}
            {sessionSaveState === "saved" && (
              <p role="status">Your session summary was saved to your progress.</p>
            )}
            {sessionSaveState === "failed" && (
              <p className="technical-error-box" role="alert">
                Your practice summary could not be saved: {sessionSaveError}
              </p>
            )}
            {section === "mcq" ? (
              <>
                <div className="technical-result-score">
                  <strong>{scorePercentage}%</strong>
                  <span>
                    {correctCount} of {questions.length} correct
                  </span>
                </div>
                <div className="technical-result-detail">
                  <h2>Improvement areas</h2>
                  {improvementTopics.length ? (
                    <ul>
                      {improvementTopics.map((topic) => (
                        <li key={topic}>{topic}</li>
                      ))}
                    </ul>
                  ) : (
                    <p>No specific weak topic identified in this attempt.</p>
                  )}
                </div>
                <div className="technical-result-detail">
                  <h2>Overall impression during the test</h2>
                  {dominantEmotion[1] ? (
                    <p>
                      The most commonly detected facial expression was{" "}
                      <strong>{dominantEmotion[0]}</strong> 
                    </p>
                  ) : (
                    <p>
                      No expression samples were recorded, so an impression
                      could not be estimated.
                    </p>
                  )}
                </div>
              </>
            ) : (
              <p>
                You recorded {recordedCount} of {questions.length} answers.
                Recordings were discarded. AI feedback was generated for{" "}
                {verbalResults.length} answer
                {verbalResults.length === 1 ? "" : "s"}.
              </p>
            )}
            {section === "verbal" && verbalScorePercentage !== null && (
              <p>
                Average rubric result: <strong>{verbalScorePercentage}%</strong>
                . AI feedback can be inaccurate; use it as practice guidance.
              </p>
            )}
            {section === "mcq" && (
              <button
                className="technical-secondary-button"
                onClick={prepareMcqRetake}
                type="button"
              >
                Attempt {focusTopic ? "another MCQ" : "another 18 MCQs"}
              </button>
            )}
            <button
              className="technical-primary-button"
              onClick={returnToSections}
              type="button"
            >
              Choose another section
            </button>
          </section>
        )}

        {section && !assessmentStarted && !sectionComplete && (
          <div className="technical-session-intro">
            <h1>
              {focusTopic
                ? `Practice ${focusTopic}`
                : section === "mcq"
                  ? "Ready for MCQ?"
                  : "Ready for Verbal?"}
            </h1>
            <p>
              {section === "mcq" && isMcqRetake
                ? focusTopic
                  ? `A new question for ${focusTopic} will be generated. Click Start to begin.`
                  : "A new set of 18 MCQs will be generated. Click Start to begin."
                : "Click Start to load questions and begin camera expression sampling."}
            </p>
          </div>
        )}

        {section && (
          <EmotionTracker
            assessmentStarted={assessmentStarted}
            assessmentComplete={sectionComplete}
            isSampling={assessmentStarted && !sectionComplete}
            questionNumber={questionIndex + 1}
            hasSubmitted={false}
            timeExpired={false}
            sampleCount={emotionSamples.length}
            onAssessmentStart={handleAssessmentStart}
            onEmotionSample={recordEmotionSample}
            startScreenClassName="technical-start"
            startButtonClassName="technical-primary-button"
            startButtonLabel="Start"
          />
        )}

        {section && !sectionComplete && questionsLoading && (
          <div className="technical-status" role="status">
            {focusTopic
              ? `Generating a question for ${focusTopic}...`
              : `Generating questions across ${TECHNICAL_TOPICS.length} technical topics...`}
          </div>
        )}

        {section && !sectionComplete && questionsError && (
          <div className="technical-status technical-error-box" role="alert">
            <p>{questionsError}</p>
            <p>Press Start to retry.</p>
          </div>
        )}

        {section &&
          !sectionComplete &&
          !questionsLoading &&
          !questionsError &&
          questions.length > 0 && (
          <section className="technical-question-card">
            <div className="technical-question-topline">
              <span>{section === "mcq" ? "MCQ" : "VERBAL"}</span>
              <span>
                Question {questionIndex + 1} of {questions.length}
              </span>
            </div>
            <div
              className="technical-progress"
              role="progressbar"
              aria-label="Question progress"
              aria-valuenow={questionIndex + 1}
              aria-valuemin={1}
              aria-valuemax={questions.length}
            >
              <span
                style={{
                  width: `${((questionIndex + 1) / questions.length) * 100}%`,
                }}
              />
            </div>
            <h1 className="technical-question">
              {questions[questionIndex].question}
            </h1>
            <p className="technical-topic-label">
              Topic: {questions[questionIndex].topic}
            </p>

            {section === "mcq" ? (
              <>
                <p className="technical-ai-disclaimer">
                  Questions and answer keys are AI-generated and may contain
                  mistakes. Use them as practice material, not an authoritative
                  source.
                </p>
                <fieldset
                  className="technical-options"
                  disabled={selectedAnswer !== undefined}
                >
                  <legend className="technical-sr-only">
                    Choose one answer
                  </legend>
                  {questions[questionIndex].options.map((option, index) => (
                    <label
                      className={`technical-option ${
                        selectedAnswer === index ? "is-selected" : ""
                      } ${
                        selectedAnswer !== undefined &&
                        index === questions[questionIndex].answerIndex
                          ? "is-correct"
                          : ""
                      } ${
                        selectedAnswer === index &&
                        index !== questions[questionIndex].answerIndex
                          ? "is-incorrect"
                          : ""
                      }`}
                      key={option}
                    >
                      <input
                        checked={selectedAnswer === index}
                        name={`technical-question-${questionIndex}`}
                        onChange={() =>
                          setAnswers((current) => ({
                            ...current,
                            [questionIndex]: index,
                          }))
                        }
                        type="radio"
                        value={index}
                      />
                      <span>{option}</span>
                    </label>
                  ))}
                </fieldset>
              </>
            ) : (
              <div className="technical-recorder">
                <p>
                  Record your response and listen back. Audio stays in this
                  page until you choose <strong>Transcribe &amp; review</strong>;
                  that action sends it to Groq. MockMeUp does not store the
                  audio or transcript.
                </p>
                <div className="technical-recorder-actions">
                  {isRecording ? (
                    <button
                      className="technical-primary-button is-recording"
                      onClick={stopRecording}
                      type="button"
                    >
                      Stop recording
                    </button>
                  ) : (
                    <button
                      className="technical-primary-button"
                      disabled={
                        isRequestingRecording ||
                        transcriptionLoading ||
                        evaluationLoading ||
                        reportState === "sending"
                      }
                      onClick={startRecording}
                      type="button"
                    >
                      {isRequestingRecording
                        ? "Requesting microphone..."
                        : recordings[questionIndex]
                          ? "Record again"
                          : "Start recording"}
                    </button>
                  )}
                  {recordings[questionIndex] && playbackUrl && !isRecording && (
                    <audio
                      className="technical-audio-player"
                      controls
                      src={playbackUrl}
                    >
                      Your browser does not support audio playback.
                    </audio>
                  )}
                </div>
                {recordingError && (
                  <p className="technical-error" role="status">
                    {recordingError}
                  </p>
                )}
                {recordings[questionIndex] &&
                  transcripts[questionIndex] === undefined &&
                  !isRecording && (
                    <button
                      className="technical-secondary-button"
                      disabled={
                        transcriptionLoading ||
                        evaluationLoading ||
                        isRequestingRecording
                      }
                      onClick={() => void transcribeCurrentRecording()}
                      type="button"
                    >
                      {transcriptionLoading
                        ? "Transcribing..."
                        : "Transcribe & review"}
                    </button>
                  )}
                {transcriptionError && (
                  <p className="technical-error" role="alert">
                    {transcriptionError}
                  </p>
                )}
                {transcripts[questionIndex] !== undefined && (
                  <div className="technical-transcript">
                    <label htmlFor="technical-answer-transcript">
                      Review or edit the transcript before evaluation
                    </label>
                    <textarea
                      id="technical-answer-transcript"
                      value={currentTranscript}
                      onChange={(event) => {
                        setTranscripts((current) => ({
                          ...current,
                          [questionIndex]: event.target.value,
                        }));
                        setEvaluations((current) => {
                          const next = { ...current };
                          delete next[questionIndex];
                          return next;
                        });
                        setEvaluationError("");
                        setReportState("");
                        setReportError("");
                      }}
                      rows={5}
                      disabled={
                        transcriptionLoading ||
                        evaluationLoading ||
                        reportState === "sending"
                      }
                    />
                    <button
                      className="technical-primary-button"
                      disabled={!currentTranscript.trim() || evaluationLoading}
                      onClick={() => void evaluateCurrentTranscript()}
                      type="button"
                    >
                      {evaluationLoading
                        ? "Evaluating..."
                        : currentEvaluation
                          ? "Re-evaluate answer"
                          : "Get AI feedback"}
                    </button>
                  </div>
                )}
                {evaluationError && (
                  <p className="technical-error" role="alert">
                    {evaluationError}
                  </p>
                )}
                {currentEvaluation && (
                  <section className="technical-ai-evaluation" aria-live="polite">
                    <p className="technical-ai-disclaimer">
                      AI-generated feedback and key points can be wrong. Use
                      them as guidance, not a definitive judgment.
                    </p>
                    <strong className={`technical-verdict verdict-${currentEvaluation.correctness}`}>
                      {currentEvaluation.correctness === "partially_correct"
                        ? "Partially correct"
                        : currentEvaluation.correctness === "correct"
                          ? "Strong response"
                          : "Needs improvement"}
                    </strong>
                    <h2>Rubric scores (0–5)</h2>
                    <ul className="technical-rubric-list">
                      {currentEvaluation.rubricScores.map((item) => (
                        <li key={item.criterion}>
                          <strong>
                            {item.criterion}: {item.score}/5
                          </strong>
                          <span>{item.evidence}</span>
                        </li>
                      ))}
                    </ul>
                    <h2>What went well</h2>
                    <ul>
                      {currentEvaluation.strengths.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <h2>Areas to improve</h2>
                    <ul>
                      {currentEvaluation.areasForImprovement.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                    <h2>Example answer</h2>
                    <p>{currentEvaluation.idealAnswer}</p>
                    {reportState === "sent" ? (
                      <p role="status">Thanks. Your report was submitted.</p>
                    ) : (
                      <div className="technical-feedback-report">
                        <p>
                          A report stores this question and rubric scores, not
                          your answer, transcript, audio, or free-text feedback.
                        </p>
                        <label>
                          Report reason
                          <select
                            value={reportReason}
                            onChange={(event) =>
                              setReportReason(event.target.value)
                            }
                            disabled={reportState === "sending"}
                          >
                            <option value="inaccurate">Inaccurate</option>
                            <option value="unfair">Unfair or irrelevant</option>
                            <option value="other">Other issue</option>
                          </select>
                        </label>
                        {reportError && (
                          <p className="technical-error" role="alert">
                            {reportError}
                          </p>
                        )}
                        <button
                          className="technical-secondary-button"
                          disabled={reportState === "sending"}
                          onClick={() => void reportCurrentEvaluation()}
                          type="button"
                        >
                          {reportState === "sending"
                            ? "Sending report..."
                            : "Report this feedback"}
                        </button>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {section === "mcq" && selectedAnswer !== undefined && (
              <p
                className={`technical-answer-feedback ${
                  selectedAnswer === questions[questionIndex].answerIndex
                    ? "is-correct"
                    : "is-incorrect"
                }`}
                role="status"
              >
                {selectedAnswer === questions[questionIndex].answerIndex
                  ? "Correct!"
                  : `Incorrect. Correct answer: ${
                      questions[questionIndex].options[
                        questions[questionIndex].answerIndex
                      ]
                    }`}
              </p>
            )}

            <div className="technical-question-actions">
              <button
                className="technical-secondary-button"
                disabled={
                  questionIndex === 0 ||
                  isRecording ||
                  isRequestingRecording ||
                  transcriptionLoading ||
                  evaluationLoading ||
                  reportState === "sending"
                }
                onClick={() => goToQuestion(questionIndex - 1)}
                type="button"
              >
                Previous
              </button>
              {questionIndex < questions.length - 1 ? (
                <button
                  className="technical-primary-button"
                  disabled={
                    isRecording ||
                    isRequestingRecording ||
                    transcriptionLoading ||
                    evaluationLoading ||
                    reportState === "sending" ||
                    (section === "mcq"
                      ? selectedAnswer === undefined
                      : !recordings[questionIndex])
                  }
                  onClick={() => goToQuestion(questionIndex + 1)}
                  type="button"
                >
                  Next question
                </button>
              ) : (
                <button
                  className="technical-primary-button"
                  disabled={
                    isRecording ||
                    isRequestingRecording ||
                    transcriptionLoading ||
                    evaluationLoading ||
                    reportState === "sending" ||
                    (section === "mcq"
                      ? selectedAnswer === undefined
                      : !recordings[questionIndex])
                  }
                  onClick={finishSection}
                  type="button"
                >
                  Finish section
                </button>
              )}
            </div>
          </section>
          )}
      </main>
    </div>
  );
}
