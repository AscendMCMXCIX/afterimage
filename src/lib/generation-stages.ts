/*
  The stages of making a playlist, reported by the server as each one actually starts
  (POST /api/generate streams them). The browser shows the current one; nothing is invented, timed
  or estimated on the client. Browser-safe.
*/

export type GenerationStage = "understand" | "find" | "match" | "build" | "finish";

export const STAGE_LABELS: Record<GenerationStage, string> = {
  understand: "Understanding your request…",
  find: "Finding suitable music…",
  match: "Finding the tracks on Spotify…",
  build: "Choosing and ordering tracks…",
  finish: "Almost done…",
};

export const STAGE_ORDER: GenerationStage[] = ["understand", "find", "match", "build", "finish"];

export type StageReporter = (stage: GenerationStage) => void;
