# AFTERIMAGE: compliance analysis (draft)

Prepared 7 December 2026 for the owner of AFTERIMAGE ("AFTERIMAGE — Playlist creation & management"; planned paid tier "Afterimage Pro").

> **This is not legal advice.** It is a working analysis written to organise the questions, not a professional opinion. Nothing here confirms that AFTERIMAGE complies with any law or platform agreement. Nothing here clears the AFTERIMAGE name for trade mark purposes, and nothing here confirms that Spotify permits a paid subscription. Have the items under [External approvals and professional review](#12-external-approvals-and-professional-review-needed) checked by a qualified Australian lawyer (and, for the EU, UK and US, local counsel) before public launch or before taking any money.

The user-facing drafts are in `src/app/legal/` (served at `/legal`). They are indexed in `docs/legal/README.md`.

**How the facts were gathered.** The product facts come from the code (`src/server/db/schema.ts`, `src/server/auth/*`, `src/server/actions/account.ts`, `src/server/jobs/tick.ts`, `src/lib/spotify-scopes.ts`, `src/lib/plans.ts`) as of today. The Spotify and hosting facts come from `docs/research/SPOTIFY_FEASIBILITY_RESEARCH.md` (cited as **[Spotify §n]** or by its source keys **[S1]–[S31]**) and `docs/research/INFRA_AND_METADATA_RESEARCH.md` (**[Infra §n]**). Those documents were themselves built from web-search excerpts, because `developer.spotify.com`, `vercel.com` and `supabase.com` could not be fetched in the research session. The legal summaries below come from general knowledge plus web searches made today. Anything not verified against a primary source is marked **unconfirmed**.

---

## 1. Summary

**Today** (private preview, at most 5 allowlisted Spotify users, invite-only, no revenue, operated by an individual in Australia):

- Few legal obligations bind AFTERIMAGE today in a strict sense. The Privacy Act 1988 probably does not apply (small business exemption). The GDPR's reach is doubtful for a closed, invite-only preview. The CCPA thresholds are not met.
- **What does bind it today:**
  - the **Spotify Developer Terms and Policy**, which apply from the first API call;
  - **Vercel Hobby's** non-commercial restriction;
  - the **Australian Consumer Law's** ban on misleading or deceptive conduct, and the new **statutory tort for serious invasions of privacy**, which applies to everyone.
- The product's design already does most of what the stricter regimes would demand at launch: data minimisation, encrypted tokens, hashed identifiers, no tracking, self-service export and deletion, and immediate deletion on disconnect.

**At public launch** (international, freemium, later paid):

- The GDPR and UK GDPR will very likely apply (Art. 3(2)(a)). That brings an **Art. 27 representative** in the EU and in the UK, **records of processing**, processor agreements and transfer safeguards.
- Australian consumer law applies in full. EU, UK and US consumer and subscription rules apply once Pro is sold. Tax registration questions arise with the first sale.

**Launch blockers** (details in §9):

1. **Spotify access.** Development Mode allows 5 users per Client ID [S5], [S6]. Extended quota is open to organisations only, with ≥250,000 monthly active users [S1], [S4]. A public Spotify-connected launch is not possible through the standard route [Spotify §2].
2. **Spotify permission to charge for a subscription is unconfirmed** [Spotify §5(b)]. Development Mode is framed as non-commercial [Infra §A6]. No paid tier until Spotify confirms in writing.
3. **Vercel Hobby forbids commercial use** [Infra §A1]. Move to a commercial plan before any revenue.
4. **A legal entity.** Spotify's extended access is organisation-only [S1]. An individual cannot apply.
5. **Placeholders** in the legal drafts: legal name, contact address, governing state, database region, EU/UK representative.
6. **Inactive-account deletion** is not automated yet (the other retention limits are, since 7 Dec 2026: `src/server/retention.ts`), and the questions about what disconnecting deletes (§8.2).
7. **A professional trade mark clearance search** for "AFTERIMAGE" (§10). A registered EU mark for AFTERIMAGE exists in class 9.

---

## 2. Facts that drive the analysis

| Fact | Source in code or docs |
|---|---|
| Sign-in only via Spotify OAuth (Authorization Code + PKCE). Base scopes: `playlist-read-private`, `playlist-read-collaborative`, `playlist-modify-private`, `playlist-modify-public`. Only these four are requested in the current version (coordinator's correction, 7 Dec 2026). The listening-history scopes (`user-top-read`, `user-read-recently-played`, `user-library-read`) are defined in code as `SPOTIFY_HISTORY_SCOPES` for a possible future opt-in "familiarity" feature, which is **not offered**. The drafts call it a future feature that will be opt-in, with the policy updated before it goes live. | `src/lib/spotify-scopes.ts`, `src/app/api/auth/spotify/route.ts` |
| Stored about users: Spotify user ID, display name, avatar URL, role, time zone, preferences, encrypted tokens (AES-256-GCM), playlists with version history (Spotify track metadata, including artist genre labels), automations, refresh runs, rotation memory (`track_history`), feedback, plan grants, usage events, sessions (SHA-256 of the token, user-agent truncated to 160 characters), security events (keyed HMAC of the IP, truncated), audit log, error records. | `src/server/db/schema.ts` |
| Not stored: email (not requested; `GET /me` no longer returns it in Development Mode [S6]), payment data, listening history (not requested in the current version; the engine does not use listening data). | coordinator; `src/lib/spotify-scopes.ts` |
| Cookies: `__Host-ai_session` (30 days, or 7 for the owner; idle 7 days), `__Host-ai_preview` (30 days), `__Host-ai_oauth` (10 min), `__Host-ai_guest` (30 days). All are httpOnly, Secure and SameSite=Lax. No local storage, no third-party scripts. | `src/server/auth/*`, `src/server/guest.ts` |
| Guests: no account. Only a hashed random guest ID plus usage counts. | `src/server/guest.ts`, `usage_events` |
| Disconnect: deletes playlists (which cascades to versions, automations, refresh runs and track history), feedback, the provider connection (tokens), the avatar URL and excluded artists. **Keeps** the `users` row (display name), the `identities` row (Spotify user ID), sessions, usage events and the audit trail. | `src/server/actions/account.ts` |
| Account deletion: cascades everything keyed to `users`. Security events and audit rows are kept with `user_id`/`actor_user_id` set to null. The deletion audit row keeps the deleted user's UUID as `target_id`. | `schema.ts`, `account.ts` |
| Automated retention: expired sessions, rate-limit rows (1 day), successful jobs (30 days), usage events (400 days). **Not automated:** security events, audit log, error records, failed jobs, inactive accounts. | `src/server/jobs/tick.ts` |
| Hosting: Vercel (US) plus managed Postgres (Supabase or Neon; region to be chosen). | brief; [Infra §A] |
| No billing code, no advertising, no analytics SDKs, no AI SDKs in `package.json`. | `package.json` |
| The genre taxonomy is original work. No MusicBrainz, Last.fm, Deezer, Discogs or Wikidata data in `src/`. | `src/engine/genres.ts`; grep |

---

## 3. Australia

### 3.1 Privacy Act 1988 (Cth) and the Australian Privacy Principles

**Does it apply now? Probably not.**
- The Act binds "APP entities". An individual carrying on a business is an "organisation", but a **small business operator** (annual turnover of A$3 million or less) is exempt (ss 6C, 6D).
- AFTERIMAGE has no turnover.
- None of the s 6D(4)/6E exceptions that pull a small business back in seems to apply:
  - it provides no health service and holds no health information;
  - it does not **disclose personal information to anyone else for a benefit, service or advantage, or collect it from anyone else for one** ("trading in personal information");
  - it is not a contracted service provider to the Commonwealth;
  - it is not a reporting entity under the AML/CTF Act;
  - it is not a credit reporting body;
  - it has not opted in under s 6EA.
- Re-test this every financial year, and whenever the business model changes. Selling or sharing data for a benefit would end the exemption immediately. AFTERIMAGE's design rules this out, and Spotify's Developer Terms forbid it [S27].

**Reform status:**
- The exposure draft of the *Privacy Amendment (Personal Data Protection) Bill 2026* (released 31 Aug 2026, consultation closed 18 Sep 2026) reportedly **does not remove the small business exemption**. Status after consultation: **unconfirmed**. Sources: [HSF Kramer, Sep 2026](https://www.hsfkramer.com/en_US/insights/2026-09/the-draft-tranche-2-privacy-act-reforms-whats-there-whats-new-and-whats-missing), [Sparke Helmore](https://www.sparke.com.au/insights/a-new-era-for-privacy-in-australia-implications-of-privacy-act-reform-tranche-2/).
- Watch for the final bill.

**The Privacy and Other Legislation Amendment Act 2024 (Royal Assent 10 Dec 2024):**
- **Statutory tort for serious invasions of privacy** (Sch 2, in force from 10 June 2025). It is a cause of action against *any* person, with **no small business exemption**. It covers intrusion upon seclusion and misuse of information, where a person had a reasonable expectation of privacy, the invasion was intentional or reckless, and it was serious. AFTERIMAGE's data and practices make this a low risk, but it applies today. A breach caused by recklessness, such as storing tokens in plain text, is the sort of thing to avoid.
- **Automated decision transparency** (APP 1.7–1.9, from **10 Dec 2026**): APP entities must describe in their privacy policies any substantially automated decisions that could significantly affect individuals' rights or interests. Playlist generation does not plausibly meet "significantly affect". The privacy draft explains the automation anyway (§3 of the policy). This applies only if AFTERIMAGE becomes an APP entity.
- **Children's Online Privacy Code:** the OAIC must develop it (due by 10 Dec 2026). It will apply to APP entities providing online services likely to be accessed by children. AFTERIMAGE is 16+ and not directed at children; check the code's final scope once registered (**unconfirmed**).
- The Act also gave the OAIC stronger enforcement powers (tiered civil penalties, infringement notices), created doxxing offences, and made it easier to designate eligible data breaches.

**Notifiable Data Breaches scheme:** this applies only to APP entities. The privacy draft commits to telling affected users anyway.

**Recommendation:**
- Follow the APPs voluntarily. The drafts do: APP 1 (an open policy), APP 2 (anonymity: guest mode), APP 3/5 (collection and notice), APP 6 (use), APP 8 (overseas disclosure), APP 11 (security, retention), APP 12/13 (access, correction).
- Optionally, opt in under s 6EA. That makes OAIC complaints available to users and signals seriousness, but it also brings OAIC jurisdiction and the NDB scheme. It is a business decision for the owner and is **not required**.

### 3.2 Australian Consumer Law (Competition and Consumer Act 2010, Sch 2)

- **Applies now:** the ban on misleading or deceptive conduct (s 18) and false representations (s 29) covers conduct "in trade or commerce", which includes the website's claims even before revenue. This means:
  - no "compliant", "secure" or "official" claims without evidence;
  - no implication of a Spotify partnership;
  - Pro is not shown as purchasable until it is.
- **Consumer guarantees** (ss 60–62: due care and skill, fitness for purpose, reasonable time) apply to services supplied to consumers. They cannot be excluded (s 64). Limiting them is possible only for services not ordinarily acquired for personal use (s 64A). The terms and Pro drafts include the non-exclusion statement and the ACCC-style wording on major failures.
- **Unfair contract terms:** standard-form consumer contracts. Since 9 Nov 2023, using an unfair term carries civil penalties. The drafts avoid the usual problem terms:
  - no unilateral variation without notice and a right to exit;
  - no broad indemnity from the user;
  - liability caps subject to the ACL;
  - no automatic renewal without clear disclosure.
  - Get a lawyer's review before launch.
- **Subscriptions:** the ACCC treats "subscription traps" as a priority. The Government has proposed a general ban on unfair trading practices, including making cancellation harder than sign-up; whether it is legislated is **unconfirmed**. The Pro draft commits to online cancellation "in as few steps as it took to subscribe", renewal reminders for annual plans, and trial-end reminders.
- **No cooling-off right** for ordinary online purchases in Australia. The ACL's unsolicited consumer agreement rules do not apply to a customer-initiated online sign-up.

### 3.3 Spam Act 2003

- **Not engaged now.** AFTERIMAGE sends no email and holds no email addresses.
- If marketing email is ever added, it needs:
  - consent (express, or genuinely inferred);
  - accurate sender identification;
  - a functional unsubscribe that is honoured within 5 working days.
- Purely transactional messages, such as receipts from Stripe, are generally not commercial electronic messages. A receipt that contains promotional content can become one.

### 3.4 Other Australian points

- **GST:** register once GST turnover reaches or is likely to reach A$75,000. Not relevant pre-revenue.
- **Social media minimum age** (Online Safety Amendment (Social Media Minimum Age) Act 2024, in force 10 Dec 2025): this applies to "age-restricted social media platforms". AFTERIMAGE has no user-to-user interaction, so it is **not applicable** on its current design. Re-check if sharing or social features are added.
- **Business structure:** a sole trader can trade under an ABN, but Spotify extended access needs an organisation [S1], and a company (Pty Ltd) limits personal liability. **Business name:** "AFTERIMAGE" would need to be registered with ASIC if trading under it as anything other than the owner's own name. Registering a business name gives **no** trade mark rights.

---

## 4. EU and UK GDPR, and ePrivacy

### 4.1 Territorial scope (Art. 3(2))

- The GDPR applies to a non-EU controller that **offers goods or services to data subjects in the EU**, whether or not payment is required (Art. 3(2)(a)). It also applies to one that **monitors their behaviour** in the EU (Art. 3(2)(b)).
- **Now:** a closed preview with 5 invite-only users, which the owner chose, is weak evidence of "offering" to the EU unless an invitee is in the EU. EDPB Guidelines 3/2018 look at intention: EU languages or currencies, EU marketing, mentions of EU customers, EU delivery. If an invitee is in the EU, treat the GDPR as applying to be safe.
- **At public launch with "international availability":** treat Art. 3(2)(a) as **applying**. Per-user taste tailoring for the user's own playlists is unlikely to be "monitoring" in the Recital 24 sense, but this does not matter once (a) applies.
- The **UK GDPR** has the same structure.

### 4.2 Obligations at launch

| Obligation | Assessment |
|---|---|
| **Art. 27 EU representative** (and a UK representative under UK GDPR Art. 27) | **Required.** The exemption needs processing to be *occasional* and unlikely to be a risk. An always-on service is not occasional. Appoint a commercial representative service in an EU member state and in the UK before offering the service there, and name them in the privacy policy (placeholder in the draft, §1). |
| Art. 6 legal bases | Contract for core features; legitimate interests for security, usage limits, audit and errors. Document a short legitimate-interests assessment for each. No consent-based processing today. |
| Arts. 12–14 transparency | Covered by the privacy draft. |
| Arts. 15–22 rights | Self-service export (JSON), correction, deletion and disconnect, plus email. **Verify the JSON export exists in the app:** it could not be found in the code on 7 Dec 2026 (see §13). |
| Art. 25 by design and default | Strong: only the four playlist scopes, no listening-history access, hashed identifiers, no tracking. If familiarity is added later, keep it opt-in, update the privacy policy first, and re-check whether consent is the better basis. |
| Art. 28 processor terms | Accept the DPAs of Vercel and of Supabase or Neon (and of Stripe and any scheduler later). Keep copies. |
| **Art. 30 records of processing** | **Required in practice.** The under-250-employees exemption does not apply where processing is not occasional. A starter record is in §11. |
| Art. 32 security | AES-256-GCM tokens, hashed sessions, CSP, rate limits. Add backups (Supabase Free has none [Infra §A2]) and an incident runbook. |
| Arts. 33–34 breach notification | 72 hours to the lead or relevant authority. With no EU establishment there is no one-stop shop, so a breach may need notifying to each relevant authority. Write a short runbook. |
| **Art. 35 DPIA** | **Likely not required.** No special-category data, no large-scale systematic monitoring, no vulnerable subjects (16+), no innovative technology at scale. At most one EDPB criterion (taste "evaluation") is arguably met, and two or more usually trigger a DPIA. Record this screening decision in writing. |
| Chapter V transfers | EU → Australia (owner access) and EU → US (Vercel; possibly the database host). Australia has **no** adequacy decision. Rely on providers' EU–US Data Privacy Framework certification where they have one (**unconfirmed** for each provider; check the DPF list) or on the SCCs in their DPAs (plus the UK IDTA/Addendum). Choosing an **EU database region** would reduce transfers of stored data. |
| Art. 8 child consent | Not relied on (the basis is contract). The 16+ minimum avoids the question. |

### 4.3 ePrivacy (cookies)

- Art. 5(3) of the ePrivacy Directive (and UK PECR reg. 6) requires consent for storing information on, or reading it from, a device, except where it is **strictly necessary** for a service the user explicitly requested.
- All four cookies are authentication, security (OAuth state/PKCE), access-control (preview pass) or allowance-enforcement (guest ID) cookies tied to features the user invokes. So **no consent banner is needed** (`/legal/cookies`).
- The guest cookie is the only arguable one. It enforces the limits of a free feature the user asked for, rather than tracking, and it holds a random value stored only hashed. Keep it that way: never use it for analytics.

### 4.4 Other EU and UK rules worth noting at launch

- **Consumer Rights Directive / UK CCRs:** a 14-day withdrawal right for online contracts.
  - For digital services, if the consumer asks for immediate performance, a proportionate payment is due on withdrawal.
  - For digital content, the right can be lost with express consent plus acknowledgement plus confirmation on a durable medium.
  - Model withdrawal form information is required.
  - Drafted in `/legal/subscription` §9, with a "full refund" option that avoids the waiver mechanics.
- **Digital Content Directive (EU) 2019/770:** conformity and remedies for digital services. Cannot be excluded.
- **UK Digital Markets, Competition and Consumers Act 2024:** new subscription contract rules (pre-contract information, reminder notices, easy exit, renewal cooling-off). Commencement date: **unconfirmed** (expected 2026). Check before selling to UK consumers.
- **Digital Services Act:** AFTERIMAGE may be an intermediary "hosting service" for playlist names and descriptions, although it publishes nothing itself; public visibility happens on Spotify.
  - Micro-enterprises are exempt from the heavier duties.
  - The basic duties would still apply: a point of contact, clear terms on content restrictions, and notice-and-action for hosting.
  - Low burden; assess at launch.
- **European Accessibility Act** (from 28 June 2025): micro-enterprises providing services are exempt. Good accessibility practice continues anyway.
- **VAT:** a non-EU seller of electronically supplied services to EU consumers must charge VAT from the first sale, with no threshold (register for the non-Union OSS scheme). The UK is similar. A **merchant of record** (e.g. Paddle, Lemon Squeezy) or Stripe Tax would handle this. Decide before Pro.

---

## 5. United States

- **CCPA/CPRA:** applies to for-profit businesses doing business in California that meet any one of these tests:
  - annual gross revenue above about **US$26.6 million** (indexed from US$25 million);
  - buying, selling or sharing personal information of **100,000+** consumers or households a year;
  - **50%+** of revenue from selling or sharing personal information.
- **None is met.** The other state laws (Virginia, Colorado, Connecticut, Texas, …) have similar volume thresholds (typically 100,000 residents, or lower with data sales). **Not met.** The privacy draft states "no sale or sharing" anyway, and treats Global Privacy Control as satisfied by default.
- **COPPA:** applies to services directed to children under 13, or with actual knowledge of collecting from them. **Avoided** by the 16+ minimum, a design not directed at children, and deletion on discovery.
- **Automatic renewal:** California's Automatic Renewal Law (amended by AB 2863, effective 1 July 2025) and other state ARLs require:
  - clear and conspicuous disclosure;
  - affirmative consent;
  - an acknowledgement;
  - online cancellation;
  - for California, annual reminders.
  - The FTC's "click-to-cancel" Negative Option Rule was **vacated** by the 8th Circuit in July 2025. ROSCA still applies to online negative-option sales.
  - The Pro draft §10 covers this.
- **Sales tax on SaaS** varies by state, and economic-nexus thresholds apply. A merchant of record avoids this.

---

## 6. App stores

**Not applicable.** AFTERIMAGE is a web app. It can be installed as a home-screen web app, which is not a store listing. If a native or store-distributed version is ever made:
- Apple's and Google's developer agreements apply;
- the store's privacy labels and data-safety forms apply;
- in-app purchase rules apply to digital subscriptions.

---

## 7. Platform agreements

### 7.1 Spotify Developer Terms (v10, effective 15 May 2025 [S27]) and Developer Policy [S28]

| Obligation | AFTERIMAGE today | Status |
|---|---|---|
| No ML/AI training on Spotify content, and no "otherwise ingesting" it into a model [S28], [S27], [S29]. Runtime LLM use is likely covered [Spotify §5(a)]. | No AI SDKs. The engine uses its own taxonomy. The drafts state this. | OK. Keep it a hard rule. |
| No selling of Spotify content or data. No passing Spotify-derived data (even aggregated or anonymised) to ad networks or data brokers. No ad-targeting profiles [S27], [S28]. | No ads, no analytics, no data sales. | OK |
| Store only what is "strictly necessary", not indefinitely; temporary caching only [S27]. No fixed TTL published [Spotify §5(d)]. | **Risk:** version history keeps full track metadata for as long as a playlist exists (up to 100 versions on Pro). | **Review.** Consider storing only track IDs plus minimal display fields, re-fetching metadata, and capping version age. |
| Delete a user's Spotify personal data when they disconnect, within 5 days [S27] (Data Protection Appendix). | Disconnect deletes playlists, feedback, tokens and the avatar immediately. **Keeps the display name and Spotify user ID** (`users`, `identities`). | **Decide** (§8.2). |
| Delete all Spotify content if API access terminates [S27]. | No procedure yet. | Write a runbook. |
| Attribution: Spotify logo (full logo), link-backs on every item, artwork not cropped or overlaid, metadata not manipulated, not shown beside similar services [S31], [S28], [S14]. | `next.config.ts` and ESLint note that artwork is unmodified. UI logo and link-back coverage **not verified** in this review. | **Verify in UI** before launch. |
| Not directed at children; block known child users [S28] (§III item 8). | 16+ policy; no age gate yet. | Add a 16+ confirmation at sign-in (outside this lane's scope). |
| No "excessive service calls", bots or artificial inflation [S28], [S27]. | Snapshot-driven change-only writes; usage limits. | OK; monitor quota [S8]. |
| Don't replicate a "core user experience" of Spotify without permission [S28], [T11]. | A playlist generator is judged case by case. | **Ask Spotify** together with the monetisation question. |
| End-user terms and privacy policy requirements (Spotify's warranty and liability disclaimers, Spotify as third-party beneficiary, no reverse engineering or derivative works). | Included in Terms §§10–11. Exact wording **unconfirmed**: the Developer Terms text could not be fetched (today's search found no excerpt either). | Check against the live Terms. |
| Commercial use: non-streaming apps may sell access or ads [S28], [T10]. A subscription is **unconfirmed** [Spotify §5(b)]. A Spotify "compliance tips" excerpt reportedly says that charging $5/month for a playlist manager is allowed [Infra §A6], but this was seen only as a search excerpt. | No billing. | **Launch blocker** until confirmed in writing. |
| Development Mode: 5 users, owner needs Premium, one shared quota, "not a foundation for a business" [S5], [S6], [S8]. | Preview within limits. | Keep the owner's Premium active (if it lapses, the app breaks [T4]). |
| Extended quota: organisations only, launched service, ≥250k MAU, key markets [S1], [S4]. | Not eligible. | **Launch blocker.** |
| Refresh tokens expire 6 months after authorisation [S12]. | Terms §7 tells users. | Build a re-consent prompt (outside scope). |

### 7.2 Vercel

- **Hobby is "only for your personal or non-commercial use"** (Terms §4 [Infra §A1]). Private testing is fine. Charging users, or arguably running a public freemium business, is not.
- **Move to Vercel Pro** (about US$20 a month per seat) or another host **before any revenue**. Ideally do it at public launch.
- Accept Vercel's DPA, and check its transfer mechanism (DPF status **unconfirmed**).

### 7.3 Database host

- Supabase Free or Neon Free. Commercial-use terms on the free tiers were **not researched** (**unconfirmed**).
- Supabase Free has **no automatic backups** [Infra §A2], which is a data-integrity risk. Neon scales to zero.
- Accept the chosen provider's DPA.
- Pick the region deliberately. An EU region reduces transfer questions for EU users; an Australian or Singapore region suits Australian users. Fill in the placeholder in the privacy draft.

### 7.4 Stripe (future)

- Stripe Services Agreement; Stripe-hosted Checkout means AFTERIMAGE never handles card data, which keeps PCI scope minimal (SAQ A).
- Stripe will collect an email for receipts, so the privacy policy must be updated before billing goes live (noted in the draft).
- Australian fees are in [Infra §A5].
- Consider a merchant of record instead, for EU, UK and US tax (§4.4, §5).

### 7.5 Data-source licences

- **MusicBrainz:** core data is CC0, but **tags, genres and ratings are CC BY-NC-SA 3.0**, and commercial use of the genre data needs a commercial licence [Infra §B1]. **Not used.** AFTERIMAGE uses its own original taxonomy (`src/engine/genres.ts`). Keep NC-licensed data out of the product unless licensed.
- **Last.fm** (Pro subscription required from 1 Dec 2026, commercial use needs approval) and **Deezer** (non-commercial only) [Infra §B3–B4]: **not used**.
- **Spotify artist genre labels** are used where Spotify supplies them, mapped to the taxonomy. They are Spotify content, subject to §7.1.
- **Inter font** (SIL OFL 1.1): keep the licence notice. It is listed on `/legal/attribution`.

---

## 8. Product gaps found during this review

### 8.1 Privacy-relevant gaps (outside the legal pages; for the engineering lane)

1. **Retention:** automated on 7 Dec 2026 in `src/server/retention.ts`, run by the scheduler's hourly housekeeping:
   - `security_events` 90 days, `app_errors` 30 days, `audit_log` 2 years, failed and dead `jobs` 90 days, successful jobs 30 days, usage events, API usage and track history about 400 days.
   - **Still open:** inactive accounts (12–24 months, with in-app notice first). `/legal/data` labels it "Planned".
2. **JSON export:** `/api/account/export` (Account → Download my data) returns the account, connections (without tokens), playlists with every stored version, schedules, refresh runs, feedback, plan grants, usage and security events (without IP hashes).
3. **16+ notice at sign-in:** the sign-in page states that continuing confirms the person is 16 or older and agrees to the Terms, with links to the Terms and Privacy Policy. It is a notice, not age verification.
4. **Backups:** none on Supabase Free. Decide a backup schedule and state the backup retention (placeholder in `/legal/data`).
5. **Error records:** confirm that `app_errors.context` never holds tokens or raw IPs (`src/server/log.ts` redacts logs; the stored context was not audited here).

### 8.2 What "disconnect" deletes

- Spotify requires deleting the user's **Spotify personal data** on disconnect [S27]. The display name and Spotify user ID came from Spotify, and AFTERIMAGE keeps them after disconnect so the account can be reconnected.
- Options:
  - (a) on disconnect, replace the display name with a neutral placeholder and keep only the Spotify ID needed to re-link, if Spotify accepts that as necessary;
  - (b) make disconnect equal to account deletion;
  - (c) ask Spotify.
- The drafts describe current behaviour accurately. Update them if the behaviour changes.

---

## 9. Launch checklist

| # | Item | Status | Owner action | Blocker |
|---|---|---|---|---|
| 1 | Spotify extended quota or partner access for public users | Not eligible (5-user Dev Mode; org-only, 250k MAU) [S1], [S5] | Set up an organisation; contact Spotify partnerships; plan a non-Spotify or guest-first route [Spotify, overall verdict] | **Yes** |
| 2 | Written Spotify confirmation that a paid subscription (Afterimage Pro) and AFTERIMAGE's use case are permitted | Unconfirmed [Spotify §5(b)], [Infra §A6] | Ask Spotify in writing; keep the answer | **Yes** (for Pro) |
| 3 | Legal entity (company or registered organisation), ABN, business name | Not done | Choose a structure with an accountant or lawyer | **Yes** (needed for item 1) |
| 4 | Commercial hosting plan (Vercel Hobby is non-commercial) | On Hobby [Infra §A1] | Move to Vercel Pro or another host before revenue or public launch | **Yes** (before revenue) |
| 5 | Fill in placeholders: legal name, contact email, governing state, DB region, scheduler, seller identity | Placeholders in `src/app/legal/_components/legal-meta.ts` and in the pages | Configure the domain and mailbox; decide the region | **Yes** |
| 6 | Lawyer review of Terms, Privacy, Pro terms (ACL, unfair contract terms, EU/UK consumer law) | Drafts only | Engage an Australian lawyer | **Yes** |
| 7 | Professional trade mark clearance for AFTERIMAGE / Afterimage Pro (AU, EU, UK, US) | Preliminary web search only (§10); EU mark 018562970 registered by a third party | Commission a search; decide whether to file in AU (classes 9, 41, 42) | **Yes** (before investing in the brand) |
| 8 | EU and UK Art. 27 representatives | Not appointed | Appoint before offering in the EU or UK | **Yes** (for EU/UK availability) |
| 9 | Records of processing (Art. 30), LIA notes, DPIA screening note | Starter in §11 | Complete and keep up to date | No (but do before launch) |
| 10 | Processor DPAs (Vercel, DB host, scheduler) and transfer mechanisms | Not checked | Accept DPAs; check DPF/SCCs | No (but do before launch) |
| 11 | Automate the planned retention limits (§8.1 item 1) | Done except inactive accounts | Engineering task | **Yes** for inactive-account deletion (the policy promises it) |
| 12 | Resolve what disconnect deletes (§8.2) | Display name and Spotify ID kept | Decide; ask Spotify if unclear | Likely yes |
| 13 | Spotify attribution (logo, link-backs, unmodified artwork) verified across the UI | Not verified here | UI review against [S31] | **Yes** (platform obligation) |
| 14 | 16+ confirmation and legal links at sign-in; footer links | Legal links being added; 16+ confirmation missing | Engineering task | **Yes** |
| 15 | JSON data export exists and matches `/legal/data` | Being built in the parallel lane; not verified | Engineering task, or edit the pages | **Yes** (the policy promises it) |
| 16 | Backups and a breach/incident runbook | None on Supabase Free | Enable backups (Supabase Pro) or a manual schedule; write the runbook | No (strongly advised) |
| 17 | Tax: GST (A$75k), EU/UK VAT on digital services from the first sale, US sales tax | N/A until revenue | Choose a merchant of record or Stripe Tax before Pro | **Yes** (for Pro) |
| 18 | Pro checkout flows: auto-renewal disclosure, consent checkbox, EU withdrawal request/waiver, renewal and trial reminders, online cancellation | Not built | Build with billing | **Yes** (for Pro) |
| 19 | Re-consent flow for 6-month refresh token expiry [S12] | Unknown | Engineering task | No (functional) |
| 20 | Re-check every **unconfirmed** item in the research docs against primary sources | Open | Allow `developer.spotify.com` etc. in the network settings; re-read | No |

---

## 10. Trade mark and naming: preliminary findings

> **This is not a trade mark clearance search.** It is a handful of web searches run on 7 Dec 2026. They went through a search engine and third-party aggregators, not the official registers, which could not be queried directly (`trademarkelite.com` could not be fetched; IP Australia, EUIPO and USPTO searches were not run). Results may be stale or incomplete. They cover exact-word hits only, not similar marks, translations or the goods and services comparison a professional search does. **Commission a professional search** (IP Australia, EUIPO, UKIPO, USPTO, WIPO Global Brand Database / Madrid, plus common-law use) **before launch and before spending on branding.**

| Where | Finding | Relevance | Source |
|---|---|---|---|
| **EUIPO** | **AFTERIMAGE**, EU trade mark **018562970**, owner **Aurogon Info & Tech (Shanghai) Co., Ltd.**, shown as **registered** (registration date reported as 7 Feb 2022). Class 9 goods include downloadable computer game software, video game programs and smartphones. The full specification, and whether classes 41 or 42 are covered, could not be confirmed. | **Highest risk found.** Class 9 covers downloadable software in general. A broad specification could be cited against an EU filing for AFTERIMAGE in class 9, or raised against use. A web-only service (class 42, and possibly class 41 for music curation) is a different class but may still be judged "similar". Needs professional assessment. | [TrademarkElite record](https://www.trademarkelite.com/europe/trademark/trademark-detail/018562970/AFTERIMAGE) (aggregator; verify on EUIPO eSearch) |
| Video game | *Afterimage* (2023), a widely released Metroidvania by Aurogon Shanghai, published by Modus Games / Maximum Entertainment on PC, PlayStation, Xbox and Switch. | Same owner as the EU mark. An established entertainment brand under the same word, with search-engine competition and possible confusion arguments in entertainment software. | [MobyGames](https://www.mobygames.com/game/202203/afterimage/ip-rights-licensing/), [Maximum Entertainment press release](https://www.maximument.com/mfn_news/maximum-entertainment-launches-gorgeous-action-adventure-title-afterimage), [Gematsu](https://www.gematsu.com/games/afterimage) |
| **USPTO** (via aggregators) | Every AFTERIMAGE record found was **dead**: 75118710 (Afterimage Corp., education/computer services, cancelled 2005); 86023093 (class 9 recordings, cancelled 2021); 75180967 (music recordings, cancelled 2004); 75126701 (abandoned 1999). Also dead: AFTER IMAGE 74512322 (Aldus, abandoned 1995), AFTER-IMAGE 73395955 and AFTERIMAGES 73497652. **No live US AFTERIMAGE mark was found**, but pending applications, and any US filing by Aurogon, were not checked. | Lower risk in the US on this evidence. Past registrations for music recordings show the word has been used in music. | [Justia 75118710](https://trademark.justia.com/751/18/afterimage-75118710.html), [Justia 86023093](https://trademarks.justia.com/860/23/afterimage-86023093.html), [Justia 75180967](https://trademark.justia.com/751/80/afterimage-75180967.html), [Justia 75126701](https://trademarks.justia.com/751/26/afterimage-75126701.html), [Alter 74512322](https://alter.com/trademarks/after-image-74512322), [Justia AFTER-IMAGE](https://trademark.justia.com/733/95/after-image-73395955.html), [Justia AFTERIMAGES](https://trademark.justia.com/734/97/afterimages-73497652.html) |
| **IP Australia** | The web search surfaced **no** AFTERIMAGE record. The nearest was AFTER-LIGHT (2458922). The search engine cannot query the register, so this proves nothing. | Unknown. Search the Australian Trade Mark Search directly. | [IP Australia search result 2458922](https://search.ipaustralia.gov.au/trademarks/search/view/2458922/details) |
| Musicians | Several artists use the name: **Afterimage** (Philippine alternative band, formed 2003); **Afterimage** (Canadian progressive metalcore, now Brand of Sacrifice); **The Afterimage** (Toronto progressive metal); **Afterimage** (New Hampshire alt-metal). There are also many tracks titled "Afterimage". | AFTERIMAGE is a music product, and these artists appear on Spotify. A search on Spotify or Google for "Afterimage" will surface bands, so the name is weak for discovery. Unregistered rights or passing-off claims are unlikely in software, but possible in music services. | [Shazam](https://shazam.com/artist/afterimage/1229915824), [Wikipedia: The Afterimage](https://www.wikipedia.org/wiki/The_Afterimage), [Viberate](https://www.viberate.com/artist/the-afterimage), [Bandcamp](https://afterimage.bandcamp.com/community) |
| App stores | **No music or playlist app named Afterimage was found.** Near names: **After Image Cam** (Tyffon Inc., iOS photo app), **Afterlight** (photo editor). | Different field. Low risk. | [After Image Cam](https://apps.apple.com/us/app/after-image-cam/id442393970), [Afterlight](https://apps.apple.com/us/app/-/id1293122457) |
| Companies | **Afterimage Labs** (pre-seed healthcare startup); an **Afterimage** creative agency and an **Afterimage** photo studio (Crunchbase). Domains `afterimage.com/.io/.app` were not checked. | Different fields. Low risk, but they compete for the name online. | [Afterimage Labs](https://jobs.upfront.com/companies/afterimage-labs-2), [Crunchbase](https://www.crunchbase.com/organization/afterimage-6019) |
| "Afterimage Pro" | No hits. | — | (search returned only "AfterShot Pro", a Corel photo editor) |

**Assessment, for discussion with a professional:**
- "Afterimage" is an ordinary English word, arbitrary (and so registrable) for playlist software, but crowded: a game, bands, agencies.
- The **registered EU mark in class 9 held by a games company** is the main obstacle to EU registration and possibly to EU use. Elsewhere, no live conflicting registration surfaced.
- Before committing:
  - (1) professional clearance in AU, EU, UK and US across classes 9, 41 and 42;
  - (2) if clear in Australia, consider filing an Australian application early (it can be the priority basis for a Madrid filing within 6 months);
  - (3) keep a fallback name in reserve;
  - (4) do not use "Spotify" or Spotify marks in the product name or logo [S31].

---

## 11. Records of processing: starter (GDPR Art. 30)

| Processing activity | Data subjects | Categories of data | Purpose | Legal basis | Recipients / processors | Transfers | Retention |
|---|---|---|---|---|---|---|---|
| Account and sign-in | Users | Spotify ID, display name, avatar URL, tokens (encrypted), sessions (hashed), user-agent | Provide the account | Contract | Vercel, DB host, Spotify | US, DB region, Australia (owner) | Until deletion; sessions ≤30 days |
| Playlist creation, management and sync | Users | Playlists, versions, Spotify track metadata, references, feedback, preferences | Core service | Contract | Vercel, DB host, Spotify | As above | Until the user deletes it, disconnects or deletes the account; versions capped by plan |
| Scheduled refreshes | Users | Schedules, time zone, refresh runs, rotation memory | Core service | Contract | Vercel, DB host, scheduler, Spotify | As above | As above |
| Allowances | Users, guests | Usage events; hashed guest ID | Fair use, cost control | Legitimate interests | Vercel, DB host | As above | 400 days |
| Security | Users, visitors | Security events with keyed IP hash; rate-limit keys | Security | Legitimate interests | Vercel, DB host | As above | 90 days; rate limits 1 day |
| Audit and errors | Users | Audit entries; error messages | Accountability, fault fixing | Legitimate interests | Vercel, DB host | As above | 2 years / 30 days |
| Private preview | Invitees | Hashed invite codes, labels, use counts | Closed preview | Legitimate interests | DB host | As above | Until the preview ends |
| Billing (future) | Subscribers | Customer reference, plan, status, country, email (via Stripe) | Sell Pro | Contract; legal obligation (tax records) | Stripe or MoR | US and others | Tax records: as required by law (Australia generally 5 years) |

Security measures: see `/legal/privacy` §10.

---

## 12. External approvals and professional review needed

1. **Spotify:** written answers on (a) a paid subscription (Afterimage Pro) for a non-streaming playlist manager; (b) whether AFTERIMAGE's generator falls foul of the "core experience" rule; (c) the route to public access (extended quota or partnership); (d) what must be deleted on disconnect (display name and user ID); (e) metadata caching and storage limits for version history; (f) attribution sign-off.
2. **Australian lawyer:** Terms, Privacy Policy, Pro terms, and liability caps under the ACL and the unfair contract terms regime; the governing law clause; whether to opt in to the Privacy Act; the business structure.
3. **Trade mark attorney:** a clearance search and filing strategy (§10).
4. **Accountant or tax adviser:** ABN and GST; EU/UK VAT on digital services; US sales tax; merchant of record versus Stripe.
5. **EU and UK representative service:** Art. 27 appointment.
6. **EU or UK counsel** (before EU/UK launch): withdrawal-right implementation, DMCC subscription rules, DSA applicability.
7. **US counsel** (before US paid launch): auto-renewal compliance across states.
8. **Hosting and database providers:** DPAs accepted, transfer mechanisms confirmed, commercial plan in place.

---

## 13. Notes for the engineering lane (not done here; outside this lane's file scope)

- Automate the retention limits in §8.1 (one clean-up step in `src/server/jobs/tick.ts`).
- Confirm or build the JSON export described in `/legal/data`.
- Add a 16+ / Terms / Privacy notice at sign-in, and footer links to `/legal`.
- Decide the disconnect behaviour (§8.2) and update the drafts to match.
- Verify Spotify attribution across the UI.
- When the owner fills in placeholders, change `src/app/legal/_components/legal-meta.ts`. Some placeholders are inline in the pages: search for `Todo` and `[`.

## Spotify Development Mode after February 2026 (checked 7 December 2026)

Spotify's "February 2026 Web API Dev Mode Changes" migration guide applies to AFTERIMAGE's app:
- the app owner's account needs Premium, or the app stops working; at most 5 users per app;
- batch lookups, browse, artist top tracks and other users' data are gone; playlist track endpoints moved to `/playlists/{id}/items`; playlists are created with `POST /me/playlists`; search returns at most 10 per request; `popularity` and several profile fields are no longer returned; playlist contents come only for playlists the user owns or collaborates on.

AFTERIMAGE's client (`src/server/spotify/`) already uses only the remaining endpoints, with those limits: single-item lookups, `/me/playlists`, `/items`, search pages of 10, and no reliance on popularity. Import is limited to playlists the person owns or collaborates on, which matches the rule.
