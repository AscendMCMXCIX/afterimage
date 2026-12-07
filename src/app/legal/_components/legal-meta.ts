/*
  Shared facts for the legal drafts. Values in square brackets are placeholders the owner must
  configure before these pages are published to anyone outside the private preview
  (docs/COMPLIANCE.md → Launch checklist).
*/
export const LAST_UPDATED = "7 December 2026";
export const PRODUCT = "AFTERIMAGE";
export const PRO = "Afterimage Pro";
export const OWNER_NAME = "[Owner legal name]";
export const CONTACT_EMAIL = "privacy@[your-domain]";
export const SUPPORT_EMAIL = "support@[your-domain]";
export const SITE_URL = "https://[your-domain]";
export const DB_REGION = "[database region]";
export const GOVERNING_STATE = "[State or territory]";

export interface LegalPage {
  href: string;
  label: string;
  summary: string;
}

export const LEGAL_PAGES: LegalPage[] = [
  { href: "/legal/terms", label: "Terms", summary: "The agreement between you and us for using AFTERIMAGE." },
  { href: "/legal/privacy", label: "Privacy", summary: "What we collect, why, where it goes, how long we keep it and your rights." },
  { href: "/legal/data", label: "Your data", summary: "How to see, export, correct and delete your data, and how long each kind is kept." },
  { href: "/legal/cookies", label: "Cookies", summary: "The four strictly necessary cookies AFTERIMAGE sets, and nothing else." },
  { href: "/legal/acceptable-use", label: "Acceptable use", summary: "What you must not do with AFTERIMAGE or through it." },
  { href: "/legal/subscription", label: "Afterimage Pro", summary: "Draft terms for the future paid tier: not yet available." },
  { href: "/legal/attribution", label: "Attribution", summary: "Spotify attribution, our independence from Spotify, and open-source licences." },
];
