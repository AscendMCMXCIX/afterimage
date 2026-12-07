import type { Metadata } from "next";
import { CONTACT_EMAIL, GOVERNING_STATE, OWNER_NAME, PRO, SITE_URL } from "../_components/legal-meta";
import { A, Callout, H3, OL, P, PageTitle, Section, Strong, Toc, Todo, UL } from "../_components/prose";

export const metadata: Metadata = { title: "Terms of Service" };

const SECTIONS = [
  { id: "about", title: "1. About these terms" },
  { id: "status", title: "2. Preview status" },
  { id: "eligibility", title: "3. Who can use AFTERIMAGE" },
  { id: "spotify", title: "4. Your Spotify account" },
  { id: "guests", title: "5. Using AFTERIMAGE as a guest" },
  { id: "plans", title: "6. Plans and allowances" },
  { id: "automation", title: "7. Scheduled refreshes" },
  { id: "your-content", title: "8. Your content" },
  { id: "our-ip", title: "9. Our software and content" },
  { id: "acceptable-use", title: "10. Acceptable use" },
  { id: "third-parties", title: "11. Spotify and other third parties" },
  { id: "availability", title: "12. Availability and changes" },
  { id: "ending", title: "13. Suspension and ending" },
  { id: "consumer-law", title: "14. Your consumer rights" },
  { id: "liability", title: "15. Disclaimers and liability" },
  { id: "changes", title: "16. Changes to these terms" },
  { id: "law", title: "17. Governing law and disputes" },
  { id: "general", title: "18. General" },
  { id: "contact", title: "19. Contact" },
];

export default function TermsPage() {
  return (
    <>
      <PageTitle
        title="Terms of Service"
        intro={<p>These terms are the agreement between you and the operator of AFTERIMAGE for using the service. Please read them with the Privacy Policy, which explains how your information is handled.</p>}
      />
      <Toc items={SECTIONS} />

      <Section id="about" title="1. About these terms">
        <P>
          AFTERIMAGE (&ldquo;AFTERIMAGE&rdquo;, &ldquo;the service&rdquo;) is a web application for creating, sequencing and automatically refreshing playlists, available at <Todo>{SITE_URL}</Todo>. It is operated by <Todo>{OWNER_NAME}</Todo>, an individual based in Australia (&ldquo;we&rdquo;, &ldquo;us&rdquo;, &ldquo;our&rdquo;).
        </P>
        <P>By using AFTERIMAGE, as a guest or with an account, you agree to these terms, the <A href="/legal/acceptable-use">Acceptable Use Policy</A> and, if you ever subscribe, the <A href="/legal/subscription">{PRO} terms</A>. If you do not agree, do not use the service.</P>
      </Section>

      <Section id="status" title="2. Preview status">
        <P>
          AFTERIMAGE is in a <Strong>private preview</Strong>. Access is by invitation, Spotify sign-in is limited to a small number of allowlisted accounts, and features may change, break or be removed without notice. There is no charge for the service during the preview. Please do not rely on AFTERIMAGE as the only copy of anything that matters to you.
        </P>
      </Section>

      <Section id="eligibility" title="3. Who can use AFTERIMAGE">
        <UL>
          <li>
            You must be <Strong>at least 16 years old</Strong>. AFTERIMAGE is not directed at children. The reasons are explained in the <A href="/legal/privacy#children">Privacy Policy</A>.
          </li>
          <li>If you are under 18, you confirm that a parent or guardian has read and agreed to these terms with you.</li>
          <li>To sign in you need a Spotify account in good standing and must be allowed to use it under Spotify&rsquo;s own terms.</li>
          <li>You must not use AFTERIMAGE if the law that applies to you prohibits it.</li>
        </UL>
      </Section>

      <Section id="spotify" title="4. Your Spotify account">
        <P>
          You sign in to AFTERIMAGE with Spotify. When you do, Spotify asks you to allow AFTERIMAGE to read your private and collaborative playlists and to create and change playlists on your behalf. AFTERIMAGE does not ask for access to your listening history. If an optional feature that uses it is added later, it will be opt-in, Spotify will ask for your permission separately, and these terms and the Privacy Policy will be updated before it goes live.
        </P>
        <UL>
          <li>We act on your Spotify account only to do what you ask: create a playlist, import one, save changes you make, or run the refresh schedule you set.</li>
          <li>Changes AFTERIMAGE makes to a playlist on Spotify are real changes to your Spotify library. Version history in AFTERIMAGE lets you restore an earlier version of a playlist managed here, but we cannot undo changes made elsewhere.</li>
          <li>
            You can withdraw AFTERIMAGE&rsquo;s access at any time: disconnect in Account settings, or remove AFTERIMAGE at <A href="https://www.spotify.com/account/apps/">spotify.com/account/apps</A>. What happens to your data when you disconnect is set out in <A href="/legal/data">Your data</A>.
          </li>
          <li>Spotify&rsquo;s own terms and privacy policy continue to apply to your Spotify account. We do not control Spotify and are not responsible for its service.</li>
        </UL>
      </Section>

      <Section id="guests" title="5. Using AFTERIMAGE as a guest">
        <P>Some features can be tried without an account, within daily guest allowances. Guest playlists are not saved to an account. To count allowances we set an anonymous cookie (see the <A href="/legal/cookies">Cookie Policy</A>). These terms apply to guests too.</P>
      </Section>

      <Section id="plans" title="6. Plans and allowances">
        <P>
          AFTERIMAGE has Guest and Free tiers, and a planned paid tier, <Strong>{PRO}</Strong>. Each tier has allowances, for example how many playlists you can generate each day, how many playlists can be refreshed automatically, and how many versions are kept. The current allowances are shown in the app. We may change the allowances of the free tiers, for example to manage costs or Spotify&rsquo;s limits on how often we may call its service.
        </P>
        <P>
          {PRO} is not yet available, and nothing in these terms is an offer to sell it. If it becomes available, it will be governed by the <A href="/legal/subscription">{PRO} terms</A>, which you will be asked to accept before paying.
        </P>
      </Section>

      <Section id="automation" title="7. Scheduled refreshes">
        <UL>
          <li>When you set a refresh schedule, you authorise AFTERIMAGE to change that playlist on Spotify automatically at the times you choose, within the rotation settings you choose, until you pause or remove the schedule.</li>
          <li>Refreshes run on a best-effort basis. A run can be late, skipped or fail, for example if Spotify is unavailable, if Spotify limits our requests, if the playlist was changed elsewhere, or if your Spotify authorisation has expired. Spotify requires you to sign in again at least every six months for scheduled refreshes to keep working.</li>
          <li>Each run is recorded in the playlist&rsquo;s history so you can see what changed and restore an earlier version.</li>
        </UL>
      </Section>

      <Section id="your-content" title="8. Your content">
        <P>
          &ldquo;Your content&rdquo; means what you write or choose in AFTERIMAGE: playlist names and descriptions, the prompts and references you use to build a playlist, your feedback and your settings. You keep any rights you have in your content. You give us a non-exclusive, worldwide, royalty-free licence to store, copy, process and send your content to Spotify only as needed to provide AFTERIMAGE to you. This licence ends when your content is deleted, except for copies we must keep by law.
        </P>
        <P>Track, artist and album information and artwork shown in AFTERIMAGE come from Spotify and belong to Spotify, its licensors or the rights holders. You get no rights in that material from us.</P>
        <P>You are responsible for your content. Do not put anything in a playlist name or description that is unlawful, infringes someone else&rsquo;s rights, or that you would not want to appear on Spotify, because playlists you make public on Spotify are visible to others there.</P>
      </Section>

      <Section id="our-ip" title="9. Our software and content">
        <P>
          The AFTERIMAGE software, design, written content, genre taxonomy and recommendation heuristics are our original work or are used under licence (see <A href="/legal/attribution">Attribution</A>). We give you a personal, non-exclusive, non-transferable, revocable right to use AFTERIMAGE in line with these terms. We keep all other rights.
        </P>
        <P>The name &ldquo;AFTERIMAGE&rdquo; and its logo are used by us as brand names. This is not a claim that they are registered trade marks.</P>
      </Section>

      <Section id="acceptable-use" title="10. Acceptable use">
        <P>
          You must follow the <A href="/legal/acceptable-use">Acceptable Use Policy</A>. In particular, and because Spotify requires it of services built on its platform, you must not:
        </P>
        <OL>
          <li>modify or create derivative works based on the Spotify platform, the Spotify service or Spotify content;</li>
          <li>decompile, reverse-engineer, disassemble or otherwise try to reduce to source code the Spotify platform, the Spotify service or any other Spotify technology, except to the extent the law allows despite this restriction;</li>
          <li>use AFTERIMAGE to infringe the rights of Spotify, artists, rights holders or anyone else.</li>
        </OL>
      </Section>

      <Section id="third-parties" title="11. Spotify and other third parties">
        <Callout title="AFTERIMAGE is not affiliated with, sponsored by or endorsed by Spotify.">
          <p>Spotify content is shown with attribution and links back to Spotify. Spotify is a trademark of Spotify AB.</p>
        </Callout>
        <UL>
          <li>
            <Strong>Spotify makes no warranties</Strong> to you about AFTERIMAGE, and to the extent the law allows, Spotify is not liable to you for any loss or damage arising from AFTERIMAGE or from these terms.
          </li>
          <li>
            <Strong>Spotify is a third-party beneficiary</Strong> of these terms and of our Privacy Policy, and is entitled to enforce them directly against you.
          </li>
          <li>We, not Spotify, are responsible for AFTERIMAGE and for supporting you in using it.</li>
          <li>Spotify may change or withdraw what its platform allows at any time. If it does, we may have to change or stop features, or the whole service, sometimes at short notice.</li>
        </UL>
        <P className="text-xs leading-6 text-fg-subtle">
          Drafting note: the three items above are included because Spotify&rsquo;s Developer Terms require services built on its platform to include equivalent wording in their end-user terms. The exact wording must be checked against the current Developer Terms before launch (docs/COMPLIANCE.md).
        </P>
      </Section>

      <Section id="availability" title="12. Availability and changes">
        <P>We aim to keep AFTERIMAGE available and working, but we do not promise it will be uninterrupted, error-free or available in every country. We may change, suspend or stop any part of the service. If we decide to close AFTERIMAGE, we will try to give you at least 30 days&rsquo; notice in the app so that you can export your data, unless something outside our control (for example a decision by Spotify) prevents it.</P>
      </Section>

      <Section id="ending" title="13. Suspension and ending">
        <UL>
          <li>You can stop using AFTERIMAGE at any time, and delete your account from Account settings.</li>
          <li>We may suspend or close your access if you seriously or repeatedly break these terms, if your use creates a security, legal or platform risk (for example a risk to our access to Spotify), or if we are required to by law or by Spotify. Where it is reasonable and safe, we will tell you why and give you a chance to fix the problem first.</li>
          <li>When your account ends, we delete your data as described in <A href="/legal/data">Your data</A>. Sections 8 (licence to your content, to the extent needed to complete deletion), 11, 14, 15 and 17 continue to apply.</li>
        </UL>
      </Section>

      <Section id="consumer-law" title="14. Your consumer rights">
        <P>
          <Strong>Nothing in these terms excludes, restricts or modifies any right or remedy you have under the Australian Consumer Law or any other law that cannot lawfully be excluded</Strong>, including the consumer guarantees that services be supplied with due care and skill and be fit for their purpose. If you live in the European Union, the United Kingdom or another country with mandatory consumer protections, you keep those protections too.
        </P>
      </Section>

      <Section id="liability" title="15. Disclaimers and liability">
        <P>Subject to section 14:</P>
        <OL>
          <li>AFTERIMAGE is provided free of charge during the preview, &ldquo;as is&rdquo; and &ldquo;as available&rdquo;. Recommendations and playlist choices are automated suggestions based on general genre heuristics; we do not promise that you will like them.</li>
          <li>We are not liable for loss that was not reasonably foreseeable, for loss caused by Spotify or another third party, or for events outside our reasonable control.</li>
          <li>
            Where the law allows us to limit our liability for failing to meet a consumer guarantee, and the service is not of a kind ordinarily acquired for personal, domestic or household use, our liability is limited to supplying the service again or paying the cost of having it supplied again.
          </li>
          <li>To the extent the law allows, our total liability to you arising out of or in connection with AFTERIMAGE is limited to the greater of A$50 and the amount you paid us in the 12 months before the claim.</li>
          <li>Nothing in these terms limits liability for death or personal injury caused by negligence, for fraud, or any other liability that cannot be limited by law.</li>
        </OL>
      </Section>

      <Section id="changes" title="16. Changes to these terms">
        <P>We may update these terms, for example when AFTERIMAGE changes, when the law changes or when Spotify&rsquo;s requirements change. We will update the date at the top of this page and, for changes that materially affect you, tell you in the app before they take effect. If you keep using AFTERIMAGE after a change takes effect, the new terms apply. If you do not agree, you can stop using AFTERIMAGE and delete your account.</P>
      </Section>

      <Section id="law" title="17. Governing law and disputes">
        <P>
          These terms are governed by the laws of <Todo>{GOVERNING_STATE}</Todo>, Australia. Please contact us first so we can try to resolve any problem informally. If you are a consumer living in another country, you may also have the right to bring proceedings in the courts of the country where you live and to rely on its mandatory consumer laws.
        </P>
      </Section>

      <Section id="general" title="18. General">
        <UL>
          <li>If any part of these terms is found to be unenforceable, the rest stays in effect.</li>
          <li>If we do not enforce a right straight away, we have not given it up.</li>
          <li>You may not transfer your rights under these terms. We may transfer ours to someone who takes over AFTERIMAGE, provided your rights are not reduced; we will tell you if this happens.</li>
          <li>These terms, with the policies they refer to, are the whole agreement between you and us about AFTERIMAGE.</li>
        </UL>
      </Section>

      <Section id="contact" title="19. Contact">
        <H3>Questions or complaints</H3>
        <P>
          Email <Todo>{CONTACT_EMAIL}</Todo>. We aim to reply within 30 days.
        </P>
      </Section>
    </>
  );
}
