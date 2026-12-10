import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const workspaceVenvPython = path.resolve(
  projectRoot,
  "..",
  ".venv",
  "Scripts",
  "python.exe"
);
const pythonCommand =
  process.env.MOCKMEUP_PYTHON ||
  (process.platform === "win32" && existsSync(workspaceVenvPython)
    ? workspaceVenvPython
    : process.platform === "win32"
      ? "py"
      : "python3");
const emotionService = spawn(
  pythonCommand,
  [path.join("server", "emotion_service.py")],
  { cwd: projectRoot, stdio: "inherit" }
);
let shuttingDown = false;
let vite;

emotionService.on("error", (error) => {
  console.error(`Could not start the DeepFace service: ${error.message}`);
});

emotionService.on("exit", (code) => {
  if (!shuttingDown && code !== 0) {
    console.error(
      "The DeepFace service stopped. The frontend will continue without emotion analysis."
    );
  }
});

waitForBackend()
  .then(() => {
    vite = spawn(
      process.execPath,
      [path.join("node_modules", "vite", "bin", "vite.js")],
      { cwd: projectRoot, stdio: "inherit" }
    );

    vite.on("error", (error) => {
      console.error(`Could not start Vite: ${error.message}`);
      stopEmotionService();
      process.exitCode = 1;
    });

    vite.on("exit", (code) => {
      stopEmotionService();
      process.exitCode = code ?? 1;
    });
  })
  .catch((error) => {
    console.error(error.message);
    stopEmotionService();
    process.exitCode = 1;
  });

function waitForBackend(attempt = 0) {
  const maxAttempts = 120;
  return new Promise((resolve, reject) => {
    if (shuttingDown) {
      reject(new Error("The backend stopped while starting."));
      return;
    }
    const request = http.get(
      "http://127.0.0.1:8000/api/auth/status",
      { timeout: 1000 },
      (response) => {
        response.resume();
        if (response.statusCode === 200) {
          resolve();
          return;
        }
        retry();
      }
    );
    request.on("timeout", () => request.destroy());
    request.on("error", retry);

    function retry() {
      if (attempt >= maxAttempts) {
        reject(
          new Error(
            "The authentication backend did not become ready at 127.0.0.1:8000. Check the Python terminal for errors."
          )
        );
        return;
      }
      setTimeout(
        () => waitForBackend(attempt + 1).then(resolve).catch(reject),
        500
      );
    }
  });
}

function stopEmotionService() {
  shuttingDown = true;
  if (!emotionService.killed) {
    emotionService.kill();
  }
}

process.once("SIGINT", () => {
  vite.kill("SIGINT");
  stopEmotionService();
});

process.once("SIGTERM", () => {
  vite.kill("SIGTERM");
  stopEmotionService();
});
