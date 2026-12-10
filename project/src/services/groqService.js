const AI_API = "/api/ai";
const QUESTION_COUNT = 10;

export const TECHNICAL_TOPICS = [
  "Programming Languages",
  "Data Structures and Algorithms",
  "Object-Oriented Programming",
  "Database Management Systems",
  "SQL",
  "Operating Systems",
  "Computer Networks",
  "Software Engineering",
  "Web Development",
  "Backend Development",
  "Software Testing",
  "Cloud Computing Fundamentals",
  "Artificial Intelligence",
  "Machine Learning",
  "Generative AI",
  "RAG and Agentic AI",
  "Computer Architecture and Organization",
  "Compiler Design",
];

async function requestAi(path, body) {
  let response;
  try {
    response = await fetch(`${AI_API}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Could not reach the AI service. Start the app and try again.");
    }
    throw error;
  }

  const responseText = await response.text();
  let payload;
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error(
      `The AI service returned an invalid response (HTTP ${response.status}).`
    );
  }
  if (!response.ok) {
    const error = new Error(
      (typeof payload.detail === "string" && payload.detail) ||
        `The AI request failed (HTTP ${response.status}).`
    );
    error.status = response.status;
    throw error;
  }
  return payload;
}

function requireQuestionList(questions, expectedCount, label) {
  if (
    !Array.isArray(questions) ||
    questions.length !== expectedCount ||
    questions.some(
      (item) =>
        typeof item?.question !== "string" ||
        !item.question.trim() ||
        !Array.isArray(item.reference_points)
    )
  ) {
    throw new Error(`The AI service returned an incomplete ${label}.`);
  }
  return questions;
}

export async function generateInterviewQuestions(category, topic) {
  if (!category?.trim() || !topic?.trim()) {
    throw new Error("Choose a topic before starting practice");
  }
  const result = await requestAi("/interview-questions", {
    category: category.trim(),
    topic: topic.trim(),
  });
  return requireQuestionList(result.questions, QUESTION_COUNT, "question set");
}

export async function generateTechnicalMcqQuestions(previousQuestions = []) {
  const result = await requestAi("/technical-questions", {
    section: "mcq",
    previous_questions: previousQuestions
      .map((question) => question?.trim())
      .filter(Boolean),
  });
  if (
    !Array.isArray(result.questions) ||
    result.questions.length !== TECHNICAL_TOPICS.length
  ) {
    throw new Error("The AI service returned an incomplete technical MCQ set.");
  }

  return result.questions.map((item, index) => {
    if (
      item.i !== index ||
      typeof item.q !== "string" ||
      !item.q.trim() ||
      !Array.isArray(item.o) ||
      item.o.length !== 4 ||
      item.o.some((option) => typeof option !== "string" || !option.trim()) ||
      !Number.isInteger(item.a) ||
      item.a < 0 ||
      item.a > 3
    ) {
      throw new Error("The AI service returned an invalid technical MCQ.");
    }
    return {
      topic: TECHNICAL_TOPICS[index],
      question: item.q.trim(),
      options: item.o.map((option) => option.trim()),
      answerIndex: item.a,
    };
  });
}

export async function generateTechnicalVerbalQuestions() {
  const result = await requestAi("/technical-questions", { section: "verbal" });
  if (
    !Array.isArray(result.questions) ||
    result.questions.length !== TECHNICAL_TOPICS.length
  ) {
    throw new Error("The AI service returned an incomplete technical verbal set.");
  }

  return result.questions.map((item, index) => {
    if (
      item.i !== index ||
      typeof item.q !== "string" ||
      !item.q.trim() ||
      !Array.isArray(item.reference_points) ||
      item.reference_points.length < 2
    ) {
      throw new Error("The AI service returned an invalid technical verbal question.");
    }
    return {
      topic: TECHNICAL_TOPICS[index],
      question: item.q.trim(),
      referencePoints: item.reference_points,
    };
  });
}

export async function evaluateInterviewAnswer(
  topic,
  question,
  answer,
  { mode = "aptitude", referencePoints = [] } = {}
) {
  if (!topic?.trim() || !question?.trim() || !answer?.trim()) {
    throw new Error("A question and submitted answer are required for evaluation");
  }
  const evaluation = await requestAi("/evaluate", {
    mode,
    topic: topic.trim(),
    question: question.trim(),
    answer: answer.trim(),
    reference_points: referencePoints,
  });
  const validCorrectness = [
    "correct",
    "partially_correct",
    "incorrect",
  ].includes(evaluation?.correctness);
  const validList = (value) =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((item) => typeof item === "string" && item.trim());
  if (
    !validCorrectness ||
    !Array.isArray(evaluation.rubricScores) ||
    evaluation.rubricScores.length !== 3 ||
    evaluation.rubricScores.some(
      (item) =>
        typeof item?.criterion !== "string" ||
        !Number.isInteger(item.score) ||
        item.score < 0 ||
        item.score > 5 ||
        typeof item.evidence !== "string" ||
        !item.evidence.trim()
    ) ||
    !validList(evaluation.strengths) ||
    !validList(evaluation.areasForImprovement) ||
    typeof evaluation.idealAnswer !== "string" ||
    !evaluation.idealAnswer.trim()
  ) {
    throw new Error("The AI service returned an incomplete evaluation. Please try again.");
  }
  return evaluation;
}

export async function generateQuestionHint(topic, question) {
  if (!topic?.trim() || !question?.trim()) {
    throw new Error("A topic and question are required to generate a hint.");
  }
  const result = await requestAi("/hint", {
    topic: topic.trim(),
    question: question.trim(),
  });
  if (typeof result.hint !== "string" || !result.hint.trim()) {
    throw new Error("The AI service returned an empty hint. Please try again.");
  }
  return result.hint.trim();
}

export function reportEvaluationFeedback(
  mode,
  topic,
  question,
  evaluation,
  reason
) {
  return requestAi("/feedback-reports", {
    mode,
    topic,
    question,
    reason,
    evaluation: {
      correctness: evaluation.correctness,
      rubric_scores: evaluation.rubricScores.map(({ criterion, score }) => ({
        criterion,
        score,
      })),
    },
  });
}
