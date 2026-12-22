import { env } from "../../../config";
import { AppError } from "../../errors/AppError";

const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";
/** Below the 30 seconds after which the client's proxy gives up, so our own message arrives. */
const REQUEST_TIMEOUT_MS = 25_000;
const MAX_OUTPUT_TOKENS = 4096;

export const isAssistantConfigured = () => Boolean(env.GEMINI_API_KEY);

export interface GeminiTurn {
  role: "user" | "model";
  text: string;
}

interface GeminiRequest {
  system: string;
  turns: GeminiTurn[];
  schema: object;
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: string; thought?: boolean }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
}

const unavailable = () =>
  new AppError(
    503,
    "The grocery assistant is not available right now. Please try again later.",
    "ASSISTANT_UNAVAILABLE",
  );

/**
 * Turns a provider failure into a client-safe error. Only the HTTP status is logged: the
 * provider's own message can contain project details.
 */
const toAppError = (status: number): AppError => {
  console.error(`[assistant] Gemini request failed with HTTP ${status}`);
  if (status === 429) {
    return new AppError(
      429,
      "The assistant is receiving too many questions right now. Please try again in a minute.",
      "ASSISTANT_BUSY",
    );
  }
  if (status === 404) {
    console.error("[assistant] GEMINI_MODEL is not available; set it to a current model");
  }
  if (status === 400 || status === 401 || status === 403 || status === 404) return unavailable();
  return new AppError(
    502,
    "The assistant could not answer just now. Please try again.",
    "ASSISTANT_FAILED",
  );
};

/**
 * Asks Gemini for a JSON answer through the REST API. Returns null when the model gave no
 * usable text (blocked by its safety filters, or empty).
 */
export const generateJson = async (request: GeminiRequest): Promise<string | null> => {
  if (!env.GEMINI_API_KEY) throw unavailable();

  const body = {
    systemInstruction: { parts: [{ text: request.system }] },
    contents: request.turns.map((turn) => ({ role: turn.role, parts: [{ text: turn.text }] })),
    generationConfig: {
      maxOutputTokens: MAX_OUTPUT_TOKENS,
      responseMimeType: "application/json",
      responseJsonSchema: request.schema,
      // Gemini 3 models reason before answering; a short chat answer needs little of that.
      ...(env.GEMINI_MODEL.startsWith("gemini-3")
        ? { thinkingConfig: { thinkingLevel: "low" } }
        : {}),
    },
  };

  let payload: GeminiResponse;
  try {
    const response = await fetch(`${API_BASE}/${env.GEMINI_MODEL}:generateContent`, {
      method: "POST",
      // The key travels in a header, never in the URL, so it cannot end up in access logs.
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) throw toAppError(response.status);
    payload = (await response.json()) as GeminiResponse;
  } catch (error) {
    if (error instanceof AppError) throw error;
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    console.error(`[assistant] Gemini request ${timedOut ? "timed out" : "could not be sent"}`);
    throw timedOut
      ? new AppError(
          504,
          "The assistant took too long to answer. Please try again.",
          "ASSISTANT_TIMEOUT",
        )
      : new AppError(
          502,
          "The assistant could not be reached. Please try again.",
          "ASSISTANT_FAILED",
        );
  }

  const text = payload.candidates?.[0]?.content?.parts
    ?.filter((part) => !part.thought)
    .map((part) => part.text ?? "")
    .join("")
    .trim();
  return text || null;
};
