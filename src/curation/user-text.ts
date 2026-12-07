/*
  UserText: text a person typed into AFTERIMAGE. It is the only text the AI interpreter accepts
  (intent/ai.ts takes `UserText`, not `string`), so a value read from Spotify (a playlist title,
  an artist name from search) cannot reach an AI request by accident: it would have to be passed
  through `fromUserInput`, which only the request handlers call with form fields.
*/

declare const userTextBrand: unique symbol;
export type UserText = string & { readonly [userTextBrand]: "UserText" };

export const USER_TEXT_MAX = 500;

/** Wraps text the person typed. Strips control characters and trims to USER_TEXT_MAX. */
export function fromUserInput(raw: string): UserText {
  const clean = raw
    .normalize("NFKC")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁦-⁩]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, USER_TEXT_MAX);
  return clean as UserText;
}
