import { randomInt } from "node:crypto";

/*
  Preview invite codes: 12 characters from an alphabet without look-alikes (no I, L, O, 0 or 1),
  shown as "XXXX-XXXX-XXXX". 31^12 ≈ 7.9 × 10^17 codes (about 59 bits), drawn with crypto.randomInt
  (uniform, no modulo bias). Only the SHA-256 of the normalised code is stored; the code is shown
  to the owner once, at creation.
*/
export const INVITE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const INVITE_GROUPS = 3;
export const INVITE_GROUP_LENGTH = 4;

export function generateInviteCode(random: (max: number) => number = randomInt): string {
  const groups: string[] = [];
  for (let g = 0; g < INVITE_GROUPS; g++) {
    let s = "";
    for (let i = 0; i < INVITE_GROUP_LENGTH; i++) s += INVITE_ALPHABET[random(INVITE_ALPHABET.length)];
    groups.push(s);
  }
  return groups.join("-");
}

export const INVITE_CODE_PATTERN = new RegExp(`^[${INVITE_ALPHABET}]{${INVITE_GROUP_LENGTH}}(-[${INVITE_ALPHABET}]{${INVITE_GROUP_LENGTH}}){${INVITE_GROUPS - 1}}$`);
