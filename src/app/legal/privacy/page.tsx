import type { Metadata } from "next";
import { CONTACT_EMAIL, DB_REGION, OWNER_NAME } from "../_components/legal-meta";
import { A, Callout, H3, P, PageTitle, Section, Strong, Table, Toc, Todo, UL } from "../_components/prose";

export const metadata: Metadata = { title: "Privacy Policy" };

const SECTIONS = [
  { id: "who", title: "1. Who we are" },
  { id: "summary", title: "2. Summary" },
  { id: "collect", title: "3. What we collect, why, and our legal basis" },
  { id: "not-collected", title: "4. What we do not collect or do" },
  { id: "guests", title: "5. Guests" },
  { id: "spotify-data", title: "6. Spotify data" },
  { id: "sharing", title: "7. Who we share information with" },
  { id: "transfers", title: "8. International transfers" },
  { id: "retention", title: "9. How long we keep information" },
  { id: "security", title: "10. Security" },
  { id: "rights", title: "11. Your rights and choices" },
  { id: "australia", title: "12. Australia: the Privacy Act and the APPs" },
  { id: "eu-uk", title: "13. EEA, UK and Switzerland: GDPR rights" },
  { id: "us", title: "14. United States: state privacy laws" },
  { id: "children", title: "15. Children and the minimum age" },
  { id: "changes", title: "16. Changes to this policy" },
  { id: "contact", title: "17. Contact and complaints" },
];

export default function PrivacyPage() {
  return (
    <>
      <PageTitle
        title="Privacy Policy"
        intro={<p>This policy explains what personal information AFTERIMAGE collects, why, who it goes to, how long it is kept and what you can do about it. It is written to be read, so it uses plain words; where a law uses a specific term, we say so.</p>}
      />
      <Toc items={SECTIONS} />

      <Section id="who" title="1. Who we are">
        <P>
          AFTERIMAGE is operated by <Todo>{OWNER_NAME}</Todo>, an individual based in Australia (&ldquo;we&rdquo;, &ldquo;us&rdquo;). For the purposes of the EU and UK General Data Protection Regulation (GDPR), we are the <Strong>controller</Strong> of the personal data described here. Contact: <Todo>{CONTACT_EMAIL}</Todo>.
        </P>
        <P>
          EU and UK representative (GDPR Article 27): <Todo>[to be appointed before AFTERIMAGE is offered to people in the EU or UK]</Todo>.
        </P>
      </Section>

      <Section id="summary" title="2. Summary">
        <Callout>
          <ul className="list-disc space-y-1.5 pl-5">
            <li>You sign in with Spotify. We store your Spotify user ID, display name and profile picture link, and encrypted Spotify access tokens. We do not ask Spotify for your email address.</li>
            <li>We store the playlists you create or import here, with their version history, your refresh schedules, feedback, preferences and time zone.</li>
            <li>We keep usage counts and basic security records. IP addresses are stored only as a keyed hash.</li>
            <li>No advertising, no third-party analytics, no tracking cookies, no sale or sharing of personal information for advertising.</li>
            <li>Spotify content is never sent to AI providers or used to train any model.</li>
            <li>If the operator turns on AI request reading, only the words you type to describe a playlist are sent to Anthropic, to help understand them. Nothing from Spotify, and nothing that identifies you, goes with them.</li>
            <li>You can export your data, disconnect Spotify (which deletes your Spotify-derived playlist data immediately) or delete your account at any time.</li>
          </ul>
        </Callout>
      </Section>

      <Section id="collect" title="3. What we collect, why, and our legal basis">
        <P>
          The table lists everything AFTERIMAGE stores about signed-in users. The &ldquo;legal basis&rdquo; column is the basis under GDPR Article 6(1) that we rely on: <Strong>contract</Strong> (Art. 6(1)(b), needed to provide the service you asked for) or <Strong>legitimate interests</Strong> (Art. 6(1)(f), where our interest is described and does not override yours). You can object to processing based on legitimate interests (section 13).
        </P>
        <Table
          caption="Personal information AFTERIMAGE stores"
          head={["Information", "Where it comes from", "Why we use it", "Legal basis"]}
          rows={[
            ["Spotify user ID, display name, profile picture link", "Spotify, when you sign in", "To create your account, recognise you when you sign in again, and show your name and picture in the app", "Contract"],
            [
              "Spotify access and refresh tokens, the permissions (scopes) you granted, connection status",
              "Spotify, when you sign in",
              "To read, create and change playlists on your behalf. Tokens are encrypted (AES-256-GCM) before storage",
              "Contract",
            ],
            [
              "Playlists you create or import here: name, description, the references and words you used to build it, its tracks, version history, locked and pinned tracks, the link to the playlist on Spotify",
              "You, and Spotify (track, artist and album names and IDs, durations, explicit flags, artist genre labels, artwork links)",
              "To build, show, edit, save, restore and sync your playlists",
              "Contract",
            ],
            [
              "Refresh schedules, time zone, refresh history (when each run happened, what it added or removed), rotation memory (which tracks a playlist has added or removed)",
              "You, and the service as it runs",
              "To refresh playlists at the times you set, avoid repeating the same songs, and show you what changed",
              "Contract",
            ],
            ["Feedback and preferences: tracks and artists you liked, disliked or excluded; explicit-content preference; discovery level; default length and rotation", "You", "To tailor playlists to what you told us", "Contract"],
            [
              "Music profile, only when the newer playlist engine is on: styles to lean towards or avoid, and artists and tracks you marked “not for me”, stored with MusicBrainz IDs; kept for “everywhere” and separately for situations such as focus or workout",
              "You (Account → Music profile, and “not for me” on tracks the newer engine chose). Never your Spotify listening, playlists or library",
              "To apply what you told us to new playlists and refreshes. You can see every entry, correct it, switch the profile off, reset it or delete it",
              "Contract",
            ],
            [
              "Usage counts: how many playlists you generated, replaced, refreshed, imported or exported, and when",
              "The service",
              "To apply the usage limits and keep costs and Spotify usage within limits",
              "Legitimate interests (fair use, cost and platform-limit control)",
            ],
            [
              "Sessions: a hash of your session token, when it was created, expires and was last used, and your browser's user-agent string",
              "Your browser",
              "To keep you signed in, let you sign out everywhere, and spot unusual sign-ins",
              "Contract (staying signed in); legitimate interests (security)",
            ],
            [
              "Security events: for example failed or suspicious sign-ins, invalid invite codes, with a keyed hash of your IP address (not the address itself); rate-limit counters",
              "Your browser and the service",
              "To protect AFTERIMAGE and its users from abuse and attacks",
              "Legitimate interests (security)",
            ],
            ["Audit log: significant actions such as disconnecting Spotify, deleting an account, or the operator changing a setting", "The service", "Accountability, investigating problems and disputes", "Legitimate interests (accountability and security)"],
            ["Error records: technical error messages", "The service", "To find and fix faults", "Legitimate interests (keeping the service working)"],
            ["Preview invitations: a hash of the invite code, its label and how often it was used", "The operator", "To limit the private preview to invited people", "Legitimate interests (running a closed preview)"],
          ]}
        />
        <H3 id="familiarity">Listening history: not collected</H3>
        <P>
          AFTERIMAGE does not request access to your top tracks, recently played tracks or saved tracks, and does not collect your listening history. Spotify sign-in asks only for the four playlist permissions. We do not use your Spotify activity to build a profile of your taste. Any personalisation comes only from what you tell AFTERIMAGE directly, such as the tracks and artists you mark &ldquo;not for me&rdquo;.
        </P>
        <H3>No payments</H3>
        <P>AFTERIMAGE is free and takes no payments, so we hold no payment or billing information about you.</P>
        <H3>No automated decisions with legal effects</H3>
        <P>Playlists are built automatically from your choices and our own genre heuristics. This does not produce legal or similarly significant effects on you (GDPR Article 22).</P>
      </Section>

      <Section id="not-collected" title="4. What we do not collect or do">
        <UL>
          <li>We do not collect your listening history, email address, password, phone number, postal address, date of birth, precise location, contacts or payment card details.</li>
          <li>We do not show advertising, use third-party analytics or tracking pixels, or set advertising or tracking cookies.</li>
          <li>We do not sell personal information, and we do not share it for cross-context behavioural advertising.</li>
          <li>We do not build listening profiles or metrics for advertising or marketing.</li>
          <li>We do not send Spotify content to AI or machine-learning providers, and we do not use it to train any model. Recommendations come from our own genre taxonomy and rules and, with the newer engine, from open data published by MusicBrainz and ListenBrainz.</li>
          <li>We do not send marketing emails (we do not have your email address).</li>
        </UL>
      </Section>

      <Section id="guests" title="5. Guests">
        <P>
          You can try some features without signing in. We do not store guest playlists or guest activity, apart from <Strong>anonymous usage counters</Strong>: a random ID kept in a cookie in your browser, stored on our side only as a hash, alongside how many guest actions were used and when. It is used to apply guest allowances and is not linked to you or to any account. Guest requests still pass through our hosting provider like any web request (section 7).
        </P>
      </Section>

      <Section id="spotify-data" title="6. Spotify data">
        <UL>
          <li>We request only the Spotify permissions the features need. We use Spotify data only to provide AFTERIMAGE to you, and we keep only what is needed to run it.</li>
          <li>
            <Strong>Disconnecting Spotify</Strong> (Account settings) deletes immediately: your playlists in AFTERIMAGE with their version history, schedules, refresh history and rotation memory; your feedback and excluded artists; your stored tokens; and your profile picture link. Your playlists on Spotify itself are not touched. Spotify requires services like ours to delete a disconnected user&rsquo;s Spotify data within five days; we do it at once.
          </li>
          <li>After disconnecting, your account record (display name, Spotify user ID, time zone and non-Spotify preferences) remains so that you can reconnect, until you delete your account.</li>
          <li>If you remove AFTERIMAGE at spotify.com/account/apps instead, our access stops working; delete your account or disconnect in AFTERIMAGE to remove the data we hold.</li>
          <li>Artwork in AFTERIMAGE is loaded directly from Spotify&rsquo;s servers, so Spotify receives your IP address when your browser loads it, under Spotify&rsquo;s privacy policy.</li>
        </UL>
      </Section>

      <Section id="sharing" title="7. Who we share information with">
        <P>We share personal information only with these service providers, only as needed to run AFTERIMAGE, and under their terms that limit their use of it:</P>
        <Table
          caption="Service providers"
          head={["Provider", "What it does", "Where"]}
          rows={[
            ["Spotify AB", "Sign-in, and the playlist actions you ask for. Spotify is an independent controller of your Spotify account data.", "Sweden and worldwide"],
            ["Vercel Inc.", "Hosts the website and runs its code; processes requests, including IP addresses, in its logs", "United States (and its global edge network)"],
            [
              <span key="db">
                Database host (<Todo>Supabase Inc. or Neon</Todo>)
              </span>,
              "Stores AFTERIMAGE's database",
              <Todo key="region">{DB_REGION}</Todo>,
            ],
            ["MetaBrainz Foundation (MusicBrainz, ListenBrainz)", "Only with the newer engine: answers look-ups for the artist names you search and the recordings being considered. The look-ups come from our servers and carry no account details. We keep each answer, with the search words that asked for it but nothing that links them to you, in our own cache for up to 37 days (7 days fresh, then kept as a fallback) so the same search does not reach them again", "United States"],
            ["Anthropic PBC", "Only if the operator turns on AI request reading: receives the words you typed to describe a playlist, to help understand them, and nothing else. Its commercial terms govern its use and retention of that text", "United States"],
            [<Todo key="sched">[Scheduler provider, if used]</Todo>, "Triggers scheduled refreshes; sees no personal data beyond a signed request", <Todo key="sr">[region]</Todo>],
          ]}
        />
        <P>
          We may also disclose information if the law requires it, to protect people&rsquo;s safety or our legal rights, or to someone who takes over AFTERIMAGE (who would have to honour this policy). We do not pass Spotify data, even aggregated or anonymised, to advertising networks, data brokers or similar businesses.
        </P>
      </Section>

      <Section id="transfers" title="8. International transfers">
        <P>
          We are in Australia, and our providers store and process information in the United States and the database region listed above. Your information may therefore be processed in countries whose privacy laws differ from yours.
        </P>
        <UL>
          <li>For Australian law (APP 8), we take reasonable steps to make sure overseas providers handle personal information consistently with the Australian Privacy Principles, by choosing providers with published data-protection terms and security commitments.</li>
          <li>
            For transfers of EU, UK or Swiss personal data, we rely on the provider&rsquo;s certification under the EU–US Data Privacy Framework (and its UK and Swiss extensions) where it has one, or on the Standard Contractual Clauses (with the UK addendum) in the provider&rsquo;s data processing agreement. <Todo>[Confirm each provider&rsquo;s mechanism before launch.]</Todo>
          </li>
          <li>Australia does not currently have an EU adequacy decision, so data you send us from the EU or UK is also transferred to Australia when we access it. You can ask us for details of the safeguards.</li>
        </UL>
      </Section>

      <Section id="retention" title="9. How long we keep information">
        <P>
          We keep personal information only for as long as it is needed for the purposes above. The full retention table, including which limits are automated today and which are still being built, is on <A href="/legal/data#retention">Your data</A>. In short: account data stays until you delete your account; Spotify-derived playlist data stays until you delete the playlist, disconnect Spotify or delete your account; sessions end after at most 30 days; usage counts are deleted after 400 days; an account unused for 12 months is deleted 30 days after it is scheduled for deletion, unless it is used again in between.
        </P>
      </Section>

      <Section id="security" title="10. Security">
        <UL>
          <li>All traffic uses HTTPS. Spotify tokens are encrypted at rest. Session tokens and invite codes are stored only as one-way hashes, and IP addresses only as keyed hashes.</li>
          <li>Each user&rsquo;s data is separated in every query. Access to the production database is limited to the operator.</li>
          <li>We use a strict Content Security Policy, short-lived sign-in state, rate limits and audit logging.</li>
        </UL>
        <P>
          No system is perfectly secure. If a data breach is likely to result in serious harm, we will notify affected people and the Office of the Australian Information Commissioner where the Notifiable Data Breaches scheme applies to us, and will in any case tell affected users. Where the GDPR applies, we will notify the relevant supervisory authority within 72 hours where required, and affected people where the risk is high.
        </P>
      </Section>

      <Section id="rights" title="11. Your rights and choices">
        <P>Wherever you live, you can:</P>
        <UL>
          <li>
            <Strong>See and export</Strong> your data: download a copy (JSON) from Account settings.
          </li>
          <li>
            <Strong>Correct</Strong> it: change playlists, schedules, feedback and preferences in the app. Your display name and picture come from Spotify; change them there and sign in again.
          </li>
          <li>
            <Strong>Delete</Strong> it: delete playlists or feedback individually, disconnect Spotify, or delete your account.
          </li>
          <li>
            <Strong>Withdraw permissions</Strong> at <A href="https://www.spotify.com/account/apps/">spotify.com/account/apps</A>.
          </li>
          <li>
            <Strong>Ask us</Strong> about anything else, or complain, at <Todo>{CONTACT_EMAIL}</Todo>.
          </li>
        </UL>
        <P>We will respond within 30 days (one month under the GDPR, which can be extended by two further months for complex requests; we will tell you if so). To protect your data, we may ask you to make the request while signed in, so that we know it comes from the account holder. Requests are free unless they are manifestly unfounded or excessive. Step-by-step instructions are on <A href="/legal/data">Your data</A>.</P>
      </Section>

      <Section id="australia" title="12. Australia: the Privacy Act and the APPs">
        <P>
          As an individual operating a small service with no revenue, we may currently be exempt from the Privacy Act 1988 (Cth) under the small business exemption. We nevertheless aim to handle personal information in line with the <Strong>Australian Privacy Principles (APPs)</Strong>, including your rights to access your information (APP 12) and to have it corrected (APP 13). You can deal with us anonymously as a guest, as far as practicable (APP 2); signing in requires a Spotify account.
        </P>
        <P>
          If you have a concern, please contact us first. If you are not satisfied with our response within 30 days, you can complain to the <Strong>Office of the Australian Information Commissioner (OAIC)</Strong>: <A href="https://www.oaic.gov.au/privacy/privacy-complaints">oaic.gov.au/privacy/privacy-complaints</A>, phone 1300 363 992. The OAIC can only deal with complaints about organisations covered by the Privacy Act.
        </P>
      </Section>

      <Section id="eu-uk" title="13. EEA, UK and Switzerland: GDPR rights">
        <P>If the EU GDPR, the UK GDPR or the Swiss Federal Act on Data Protection applies to you, you have the right to:</P>
        <UL>
          <li>access your personal data and receive a copy (Art. 15);</li>
          <li>have inaccurate data corrected (Art. 16);</li>
          <li>have your data erased (Art. 17);</li>
          <li>restrict processing in certain cases (Art. 18);</li>
          <li>receive the data you gave us in a structured, machine-readable format and have it sent to another controller (Art. 20, data portability);</li>
          <li>object to processing based on legitimate interests (Art. 21). We will stop unless we have compelling legitimate grounds, such as security;</li>
          <li>
            complain to a supervisory authority: in the EU, the authority in the country where you live or work (list at <A href="https://www.edpb.europa.eu/about-edpb/about-edpb/members_en">edpb.europa.eu</A>); in the UK, the Information Commissioner&rsquo;s Office (<A href="https://ico.org.uk/make-a-complaint/">ico.org.uk</A>); in Switzerland, the FDPIC.
          </li>
        </UL>
        <P>We do not rely on consent for any processing today, so there is no consent to withdraw; if we ever do, you will be able to withdraw it at any time.</P>
      </Section>

      <Section id="us" title="14. United States: state privacy laws">
        <P>
          We do not believe AFTERIMAGE currently meets the thresholds of the California Consumer Privacy Act as amended by the CPRA, or of similar state laws. We still offer their rights to everyone:
        </P>
        <UL>
          <li>
            <Strong>We do not sell or share personal information</Strong> (as those laws define &ldquo;sell&rdquo; and &ldquo;share&rdquo;), and have not done so in the past 12 months. There is nothing to opt out of; browsers sending a Global Privacy Control signal are treated the same way.
          </li>
          <li>We do not use or disclose sensitive personal information for purposes that would give a right to limit it.</li>
          <li>You can ask to know, access, correct and delete your personal information, and you will not be treated differently for using these rights.</li>
          <li>Categories collected in the past 12 months: identifiers (Spotify user ID, hashed IP address), internet activity within AFTERIMAGE (usage counts, security events), and inferences limited to your stated preferences. Sources, purposes and recipients are set out in sections 3 and 7.</li>
        </UL>
      </Section>

      <Section id="children" title="15. Children and the minimum age">
        <P>
          AFTERIMAGE is <Strong>for people aged 16 and over</Strong> and is not directed at children. We set the minimum at 16 because:
        </P>
        <UL>
          <li>under the GDPR, the age at which a person can consent to online services for themselves is set by each country between 13 and 16, so 16 works everywhere in the EU and UK;</li>
          <li>Spotify&rsquo;s Developer Policy prohibits services built on its platform that are directed at children, and Spotify&rsquo;s own minimum age varies by country;</li>
          <li>it keeps AFTERIMAGE well clear of children&rsquo;s privacy laws such as the US Children&rsquo;s Online Privacy Protection Act (under 13) and the Children&rsquo;s Online Privacy Code that the 2024 amendments to Australia&rsquo;s Privacy Act require.</li>
        </UL>
        <P>We do not knowingly collect personal information from anyone under 16. If we learn that a user is under 16, we will delete their account and data. If you believe a child is using AFTERIMAGE, contact us.</P>
      </Section>

      <Section id="changes" title="16. Changes to this policy">
        <P>We will update the date at the top of the page when this policy changes, and tell you in the app before any change that materially affects how your information is used takes effect.</P>
      </Section>

      <Section id="contact" title="17. Contact and complaints">
        <P>
          Privacy contact: <Todo>{CONTACT_EMAIL}</Todo>. Operator: <Todo>{OWNER_NAME}</Todo>, Australia.
        </P>
      </Section>
    </>
  );
}
