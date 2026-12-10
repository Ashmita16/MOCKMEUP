const VALID_EMOTIONS = new Set([
  "happy",
  "sad",
  "angry",
  "fear",
  "surprise",
  "disgust",
  "neutral",
]);

export async function analyzeExpressionFrame(frame, signal) {
  let response;
  try {
    response = await fetch("/api/emotion", {
      method: "POST",
      headers: {
        "Content-Type": "image/jpeg",
      },
      body: frame,
      signal,
      credentials: "same-origin",
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw error;
    }

    throw new Error(
      "Cannot reach the local DeepFace service. Start it in another terminal with `py server\\emotion_service.py`."
    );
  }

  if (!response.ok) {
    const responseText = await response.text();
    let detail = "";

    if (response.status === 502) {
      throw new Error(
        "Vite cannot reach the local DeepFace service at 127.0.0.1:8000. Start it in another terminal with `py server\\emotion_service.py`."
      );
   }

    try {
      detail = JSON.parse(responseText).detail || "";
    } catch {
      if (/ECONNREFUSED|proxy error/i.test(responseText)) {
        throw new Error(
          "Cannot reach the local DeepFace service. Start it in another terminal with `py server\\emotion_service.py`."
        );
      }
    }

    throw new Error(
      detail ||
        `DeepFace returned HTTP ${response.status}. Check the emotion service terminal for details.`
    );
  }

  const result = await response.json();

  if (result.emotion === null) {
    return null;
  }

  if (!VALID_EMOTIONS.has(result.emotion)) {
    throw new Error("Emotion analysis returned an unsupported result");
  }

  return result.emotion;
}
