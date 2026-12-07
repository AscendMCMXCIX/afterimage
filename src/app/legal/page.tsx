import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_EMAIL, LEGAL_PAGES, OWNER_NAME } from "./_components/legal-meta";
import { A, P, PageTitle, Section, Strong, Todo, UL } from "./_components/prose";

export const metadata: Metadata = { title: { absolute: "Legal · AFTERIMAGE" } };

export default function LegalIndexPage() {
  return (
    <>
      <PageTitle
        title="Legal"
        intro={
          <p>
            AFTERIMAGE is a playlist creation and management service run by an individual in Australia, <Todo>{OWNER_NAME}</Todo>. It is in a private preview: sign-in is limited to a handful of invited Spotify accounts, and nothing is for sale.
          </p>
        }
      />

      <ul className="space-y-3">
        {LEGAL_PAGES.map((p) => (
          <li key={p.href}>
            <Link href={p.href} className="panel block p-4 transition-colors hover:border-border-strong">
              <span className="text-md font-semibold text-fg">{p.label}</span>
              <span className="mt-1 block text-sm leading-6 text-fg-subtle">{p.summary}</span>
            </Link>
          </li>
        ))}
      </ul>

      <Section id="short-version" title="The short version">
        <UL>
          <li>You sign in with Spotify. We never see your Spotify password, and we do not ask Spotify for your email address.</li>
          <li>We store what the service needs to work: your Spotify user ID and display name, encrypted access tokens, the playlists you make or import here with their history, your schedules, feedback and preferences, and basic security records.</li>
          <li>No advertising, no third-party analytics, no tracking cookies, no selling or sharing of personal information, and no use of Spotify content to train or feed AI models.</li>
          <li>Disconnecting Spotify deletes your playlists, history, schedules, feedback and tokens here straight away. Deleting your account deletes everything linked to it.</li>
          <li>You must be at least 16 to use AFTERIMAGE.</li>
          <li>
            <Strong>AFTERIMAGE is not affiliated with or endorsed by Spotify.</Strong>
          </li>
        </UL>
      </Section>

      <Section id="contact" title="Contact">
        <P>
          Questions, requests and complaints about these documents or your data: <Todo>{CONTACT_EMAIL}</Todo>. You can also manage most things yourself from Account settings; see <A href="/legal/data">Your data</A>.
        </P>
      </Section>
    </>
  );
}
