export async function transcribeAudio(audio, signal) {
  let response;
  try {
    response = await fetch("/api/audio/transcribe", {
      method: "POST",
      credentials: "same-origin",
      signal,
      headers: {
        "Content-Type": audio.type || "audio/webm",
      },
      body: audio,
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Could not reach the audio transcription service.");
    }
    throw error;
  }

  const responseText = await response.text();
  let payload;
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error(
      `The transcription service returned an invalid response (HTTP ${response.status}).`
    );
  }
  if (!response.ok) {
    throw new Error(
      (typeof payload.detail === "string" && payload.detail) ||
        `Audio transcription failed (HTTP ${response.status}).`
    );
  }
  if (typeof payload.transcript !== "string" || !payload.transcript.trim()) {
    throw new Error("No speech was detected. Try recording your answer again.");
  }
  return payload.transcript.trim();
}
