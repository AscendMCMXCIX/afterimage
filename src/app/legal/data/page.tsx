import type { Metadata } from "next";
import { CONTACT_EMAIL } from "../_components/legal-meta";
import { A, Callout, H3, OL, P, PageTitle, Section, Strong, Table, Todo, UL } from "../_components/prose";

export const metadata: Metadata = { title: "Your data" };

export default function DataPage() {
  return (
    <>
      <PageTitle
        title="Your data"
        intro={
          <p>
            How to see, export, correct and delete what AFTERIMAGE holds about you, and how long each kind of information is kept. For what is collected and why, see the <A href="/legal/privacy">Privacy Policy</A>.
          </p>
        }
      />

      <Section id="access" title="See and export your data">
        <OL>
          <li>Sign in and open Account settings.</li>
          <li>Choose to export your data. You get a JSON file with your account details, preferences, playlists and their versions, schedules, refresh history, feedback and usage counts.</li>
        </OL>
        <P>
          The export is machine-readable, so you can keep it or move it to another service (data portability). It does not include secrets such as your Spotify tokens, which are of no use outside AFTERIMAGE. If you want something the export does not contain, such as security records linked to your account, email <Todo>{CONTACT_EMAIL}</Todo>.
        </P>
      </Section>

      <Section id="correct" title="Correct your data">
        <UL>
          <li>Playlists, names, descriptions, schedules, feedback and preferences can be changed directly in the app.</li>
          <li>Your display name and profile picture come from Spotify. Change them in Spotify, then sign out and sign in again.</li>
          <li>For anything else that is wrong, email us and we will correct it.</li>
        </UL>
      </Section>

      <Section id="delete" title="Delete your data">
        <H3>Delete one playlist or one piece of feedback</H3>
        <P>Delete it in the app. A deleted playlist is removed with its version history, schedule, refresh history and rotation memory. The playlist on Spotify is not touched; delete it in Spotify if you want it gone there too.</P>

        <H3>Disconnect Spotify</H3>
        <P>Account settings → Disconnect. This deletes at once:</P>
        <UL>
          <li>every playlist in AFTERIMAGE, with its versions, schedule, refresh history and rotation memory;</li>
          <li>your feedback and excluded artists;</li>
          <li>your Spotify access and refresh tokens;</li>
          <li>your profile picture link.</li>
        </UL>
        <P>Your account record (display name, Spotify user ID, time zone and other preferences) remains so that you can reconnect later. To remove it, delete your account.</P>

        <H3>Delete your account</H3>
        <P>
          Account settings → Delete account, and type <code className="font-mono text-xs">DELETE</code> to confirm. This signs you out on every device and deletes your account and everything linked to it: playlists, versions, schedules, refresh history, feedback, preferences, tokens, sessions and usage counts. Your playlists on Spotify are not touched.
        </P>
        <P>
          Records kept for security and accountability (security events and the audit log) are unlinked from your account, not deleted at once, and are removed on the schedule below. An audit entry records that an account was deleted, using its random internal ID only.
        </P>

        <H3>Remove access from Spotify&rsquo;s side</H3>
        <P>
          You can also remove AFTERIMAGE at <A href="https://www.spotify.com/account/apps/">spotify.com/account/apps</A>. That stops our access to your Spotify account, but does not delete what AFTERIMAGE holds; disconnect or delete your account here as well.
        </P>
      </Section>

      <Section id="retention" title="How long each kind of information is kept">
        <Callout>
          <p>
            &ldquo;Automatic&rdquo; means AFTERIMAGE already enforces the limit. &ldquo;Planned&rdquo; means the limit is our commitment but the automatic clean-up is still being built; until it is, the operator applies it by hand. <Strong>All planned limits must be automated before public launch.</Strong>
          </p>
        </Callout>
        <Table
          caption="Retention periods"
          head={["Information", "Kept until", "Status"]}
          rows={[
            ["Account record: display name, Spotify user ID, time zone, preferences", "You delete your account", "Automatic (on deletion)"],
            ["Spotify access and refresh tokens", "You disconnect or delete your account. Spotify itself stops honouring a refresh token 6 months after you authorised it", "Automatic"],
            ["Playlists, versions, schedules, refresh history, rotation memory", "You delete the playlist, disconnect Spotify or delete your account", "Automatic"],
            ["Older playlist versions", "Removed when a new version is saved and the version limit (50 by default) is exceeded", "Automatic"],
            ["Feedback and excluded artists", "You remove them, disconnect Spotify or delete your account", "Automatic"],
            ["Listening history (top, recently played or saved tracks)", "Not collected. AFTERIMAGE does not request access to it", "Not collected"],
            ["Sessions", "Sign-out, or expiry: at most 30 days, or 7 days without use. Expired sessions are removed by routine clean-up", "Automatic"],
            ["Usage counts (signed-in and guest)", "400 days, then deleted", "Automatic"],
            ["Rate-limit counters", "About 1 day", "Automatic"],
            ["Background job records", "Successful jobs: 30 days. Failed jobs: until reviewed, at most 90 days", "Automatic"],
            ["Security events (with keyed IP hash)", "90 days", "Automatic"],
            ["Error records", "30 days", "Automatic"],
            ["Service health counts (how many requests of each kind succeeded or failed, and how long they took; no account, content or address)", "90 days", "Automatic"],
            ["Duplicate-request protection: a random key for each save, sync or import, a fingerprint of what was asked, and the answer it got (such as the new playlist's ID), so a repeated request doesn't run twice", "1 day", "Automatic"],
            ["Work in progress in your browser tab (an unsaved playlist, the Create form, unsaved edits), on your device only", "You save, close the tab or sign out in that browser", "Automatic"],
            ["Audit log", "2 years", "Automatic"],
            ["Inactive accounts", "After 12 months without sign-in or use, the account is scheduled for deletion and deleted 30 days later, with everything in it. Signing in or using AFTERIMAGE at any point cancels it. The account page shows the policy; accounts with an automated playlist that is still refreshing are kept", "Automatic"],
            ["Hosting provider request logs (Vercel)", "As set by Vercel's own log retention", "Provider-controlled"],
            ["Database backups", <span key="bk">Deleted data can remain in a backup for up to <Todo>[N days]</Todo> until that backup expires</span>, "To be configured"],
            ["Guest playlists", "Not stored", "Automatic"],
          ]}
        />
      </Section>

      <Section id="help" title="Help with a request">
        <P>
          Email <Todo>{CONTACT_EMAIL}</Todo>. We respond within 30 days and do not charge for requests. To protect your account we may ask you to confirm the request while signed in. If you are unhappy with our response, the <A href="/legal/privacy#australia">Privacy Policy</A> explains how to complain to a regulator.
        </P>
      </Section>
    </>
  );
}
