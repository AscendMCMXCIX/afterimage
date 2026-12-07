import type { Metadata } from "next";
import { CONTACT_EMAIL } from "../_components/legal-meta";
import { A, P, PageTitle, Section, Strong, Todo, UL } from "../_components/prose";

export const metadata: Metadata = { title: "Acceptable Use Policy" };

export default function AcceptableUsePage() {
  return (
    <>
      <PageTitle
        title="Acceptable Use Policy"
        intro={
          <p>
            This policy is part of the <A href="/legal/terms">Terms of Service</A>. It exists to keep AFTERIMAGE safe and lawful, and because our access to Spotify depends on how the service is used. Breaking it can lead to suspension or closure of your account.
          </p>
        }
      />

      <Section id="do-not" title="You must not">
        <UL>
          <li>break any law, or use AFTERIMAGE to infringe anyone&rsquo;s copyright, trade marks, privacy or other rights;</li>
          <li>put unlawful, hateful, harassing, sexually explicit or otherwise objectionable text in playlist names or descriptions, or impersonate someone else;</li>
          <li>use AFTERIMAGE to artificially inflate plays, follows or other counts on Spotify, or to manipulate charts, rankings or royalties;</li>
          <li>use bots, scripts, scrapers or other automated means to access AFTERIMAGE, other than the scheduled refreshes the service itself provides;</li>
          <li>try to get around plan allowances, rate limits, the private preview gate or any security measure, for example by creating several accounts or clearing cookies to reset guest allowances;</li>
          <li>probe, scan or test the vulnerability of AFTERIMAGE without our written permission (see &ldquo;Reporting security issues&rdquo; below), or interfere with or overload the service;</li>
          <li>access or try to access another user&rsquo;s data or account;</li>
          <li>copy, download in bulk, sell, resell, rent or redistribute Spotify content (track, artist and album information or artwork) obtained through AFTERIMAGE, or use it to build a database or a competing service;</li>
          <li>use AFTERIMAGE, or anything obtained through it, to train or feed an artificial intelligence or machine-learning model;</li>
          <li>modify or create derivative works of the Spotify platform, service or content, or decompile or reverse-engineer Spotify technology;</li>
          <li>crop, overlay, blur or otherwise alter Spotify artwork, or remove Spotify attribution, when sharing material from AFTERIMAGE;</li>
          <li>share your sign-in session, preview pass or invitation code with others, or sell access to AFTERIMAGE;</li>
          <li>let anyone under 16 use AFTERIMAGE through your account.</li>
        </UL>
      </Section>

      <Section id="enforcement" title="What we may do">
        <P>
          If we reasonably believe this policy has been broken, we may remove the content concerned, limit features, pause scheduled refreshes, or suspend or close the account, as set out in section 13 of the <A href="/legal/terms#ending">Terms</A>. We will act proportionately and, where it is safe and lawful, tell you why.
        </P>
      </Section>

      <Section id="security" title="Reporting security issues">
        <P>
          If you find a security problem, please tell us at <Todo>{CONTACT_EMAIL}</Todo> before telling anyone else, and do not access more data than needed to show the problem. <Strong>We will not take action against good-faith reports</Strong> that follow this approach.
        </P>
      </Section>

      <Section id="report" title="Reporting misuse">
        <P>
          To report misuse or content that infringes your rights, email <Todo>{CONTACT_EMAIL}</Todo> with enough detail for us to find it.
        </P>
      </Section>
    </>
  );
}
