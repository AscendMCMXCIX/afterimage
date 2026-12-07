# Legal drafts

**Drafts, not legal advice.** None of these documents has been reviewed by a lawyer. They describe AFTERIMAGE as built on 7 December 2026. They must be reviewed by a professional, and their placeholders filled in, before public launch. The analysis behind them, the launch blockers and the review list are in [`docs/COMPLIANCE.md`](../COMPLIANCE.md).

The drafts are Next.js pages, so the published text and the source are the same thing. They are static server components under `src/app/legal/`, open without the private-preview pass (`/legal` is in `OPEN_PREFIXES`, `src/lib/preview-policy.ts`).

| Page | Route | Source |
|---|---|---|
| Overview | `/legal` | `src/app/legal/page.tsx` |
| Terms of Service | `/legal/terms` | `src/app/legal/terms/page.tsx` |
| Privacy Policy (GDPR bases, APPs and OAIC, GDPR/UK rights, US state law, children) | `/legal/privacy` | `src/app/legal/privacy/page.tsx` |
| Your data: access, export, correction, deletion, retention table | `/legal/data` | `src/app/legal/data/page.tsx` |
| Cookie Policy | `/legal/cookies` | `src/app/legal/cookies/page.tsx` |
| Acceptable Use Policy | `/legal/acceptable-use` | `src/app/legal/acceptable-use/page.tsx` |
| Afterimage Pro subscription terms (not yet available) | `/legal/subscription` | `src/app/legal/subscription/page.tsx` |
| Attribution and open-source licences | `/legal/attribution` | `src/app/legal/attribution/page.tsx` |

Shared pieces:
- `src/app/legal/layout.tsx`: top bar, page navigation, the "Draft — not legal advice" notice and the last-updated date;
- `src/app/legal/_components/legal-meta.ts`: the date, placeholders and page list;
- `src/app/legal/_components/prose.tsx`: headings, tables and the `Todo` placeholder marker.

## Before publishing

1. Fill in the placeholders. Most are in `legal-meta.ts` (owner legal name, contact email, site URL, database region, governing state). Others are inline: search the pages for `<Todo>`.
2. Make sure the pages match the product. In particular, the JSON export, the planned retention limits and the disconnect behaviour are flagged in `docs/COMPLIANCE.md` §8.
3. Regenerate the licence table on `/legal/attribution` whenever `package.json` changes.
4. Update `LAST_UPDATED` whenever the substance of a document changes, and tell users in the app about material changes.
5. Get the professional reviews listed in `docs/COMPLIANCE.md` §12.
