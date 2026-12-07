/*
  The owner's AI policy (7 Dec 2026, docs/CHATGPT.md): AFTERIMAGE uses no paid AI APIs and no AI
  provider other than the owner's own ChatGPT subscription. This constant is checked before any AI
  provider is reached, whatever the feature flags or environment variables say; the earlier
  Anthropic interpreter stays in the code, unused, so nothing is destroyed and the decision is
  visible in one place.

  ChatGPT runs through the manual handoff today (the person copies the request and pastes the
  answer: AFTERIMAGE calls nothing) and, once OpenAI approves AFTERIMAGE for Sign in with ChatGPT,
  through the owner's own plan (src/server/creative/chatgpt.ts). Neither is billed per use.
*/

/** Paid, per-use AI APIs (the Anthropic API, the OpenAI API billed per token, any other). Never true. */
export const PAID_AI_APIS_ALLOWED = false as const;
