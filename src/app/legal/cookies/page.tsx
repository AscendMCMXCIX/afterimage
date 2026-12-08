import type { Metadata } from "next";
import { A, Callout, H3, P, PageTitle, Section, Strong, Table, UL } from "../_components/prose";

export const metadata: Metadata = { title: "Cookie Policy" };

export default function CookiesPage() {
  return (
    <>
      <PageTitle
        title="Cookie Policy"
        intro={<p>AFTERIMAGE sets four cookies. All of them are strictly necessary for something you ask for, none is used for analytics, advertising or tracking, and none is shared with anyone else.</p>}
      />

      <Section id="list" title="The cookies we set">
        <Table
          caption="Cookies set by AFTERIMAGE"
          head={["Name", "What it does", "Lasts", "Set when"]}
          rows={[
            [
              <code key="s" className="font-mono text-xs">__Host-ai_session</code>,
              "Keeps you signed in. Holds a random token; our database stores only a hash of it.",
              "Up to 30 days (7 for the operator account). Stops working after 7 days without use, or as soon as you sign out.",
              "You sign in",
            ],
            [
              <code key="p" className="font-mono text-xs">__Host-ai_preview</code>,
              "A signed pass that lets you into the private preview after you redeem an invitation or sign in with preview access.",
              "30 days",
              "You redeem an invite or sign in during the private preview",
            ],
            [
              <code key="o" className="font-mono text-xs">__Host-ai_oauth</code>,
              "Holds signed, temporary sign-in state (a random value, a PKCE verifier and the page to return to) so the Spotify sign-in can be completed safely and cannot be forged.",
              "10 minutes; deleted when sign-in completes",
              "You start signing in with Spotify",
            ],
            [
              <code key="g" className="font-mono text-xs">__Host-ai_guest</code>,
              "A random, anonymous ID used only to count guest allowances (for example, how many playlists a guest has generated today). We store only a hash of it.",
              "30 days",
              "You use a feature as a guest",
            ],
          ]}
        />
        <P>
          All four are first-party, <code className="font-mono text-xs">HttpOnly</code> (page scripts cannot read them), <code className="font-mono text-xs">Secure</code> (sent only over HTTPS) and <code className="font-mono text-xs">SameSite=Lax</code>. The <code className="font-mono text-xs">__Host-</code> prefix means the browser accepts them only from our own domain over HTTPS. When AFTERIMAGE runs on a developer&rsquo;s own computer over plain HTTP, the same cookies are named without the prefix.
        </P>
        <P>
          AFTERIMAGE keeps work in progress in your browser tab&rsquo;s session storage, so a reload or a dropped connection doesn&rsquo;t lose it: a playlist you haven&rsquo;t saved yet, what you entered on the Create page, and unsaved edits to a saved playlist. It stays on your device, is never sent to us or anyone else for analytics, and is removed when you close the tab, save, or sign out in this browser (every open AFTERIMAGE tab clears it). If your session simply expires, it stays until you close the tab. Two things are kept in your browser&rsquo;s local storage instead, because they have to outlive the tab when your phone closes the app. The Import page&rsquo;s list of playlists waiting to import holds those playlists&rsquo; names and Spotify ids and how each import went. While a playlist is being generated for a signed-in person, its request and a one-time reference for it are kept so the playlist is collected when AFTERIMAGE next opens, rather than made (and counted) again; they are removed when the playlist arrives or the generation ends. Both are only ever used for the account that started them. Both are removed when you sign out in this browser, and the next time AFTERIMAGE opens once they are too old (12 hours for the import list, ten minutes for a generation), once your session has ended, or once another account is signed in. Like the cookies above, all of this storage is strictly necessary for the feature you are using. AFTERIMAGE does not load third-party scripts, analytics, pixels or fonts from other sites.
        </P>
      </Section>

      <Section id="why-no-banner" title="Why there is no cookie banner">
        <Callout>
          <p>Cookie rules require consent for storing information on your device unless it is strictly necessary to provide a service you have asked for. Every cookie above falls into that exception, so we do not ask for consent and do not show a banner. If we ever add a cookie that is not strictly necessary, we will ask first.</p>
        </Callout>
        <H3>The rules we follow</H3>
        <UL>
          <li>
            <Strong>EU:</Strong> Article 5(3) of the ePrivacy Directive (2002/58/EC), as implemented in each member state, exempts storage that is &ldquo;strictly necessary&rdquo; for a service explicitly requested by the user. Authentication, security and load-related cookies are recognised examples in European regulators&rsquo; guidance. Where the cookies involve personal data, the GDPR also applies; our legal basis is described in the Privacy Policy.
          </li>
          <li>
            <Strong>UK:</Strong> regulation 6 of the Privacy and Electronic Communications Regulations 2003 has the same strictly-necessary exemption.
          </li>
          <li>
            <Strong>Australia:</Strong> there is no separate cookie consent law. Information collected through cookies can be personal information under the Privacy Act 1988, and we handle it in line with the Australian Privacy Principles (see the <A href="/legal/privacy#australia">Privacy Policy</A>).
          </li>
          <li>
            <Strong>United States:</Strong> our cookies are not used to sell or share personal information or for targeted advertising.
          </li>
        </UL>
      </Section>

      <Section id="third-party" title="Other sites">
        <UL>
          <li>When you sign in, you are sent to Spotify&rsquo;s sign-in page at accounts.spotify.com. Spotify sets its own cookies there under its own cookie policy; we cannot read or control them.</li>
          <li>Album and playlist artwork is loaded straight from Spotify&rsquo;s image servers. Those image requests do not set cookies from us, but Spotify can see your IP address.</li>
        </UL>
      </Section>

      <Section id="control" title="Controlling cookies">
        <P>You can block or delete cookies in your browser settings. If you block AFTERIMAGE&rsquo;s cookies, signing in and guest allowances will not work, because these cookies are what make them work. Signing out deletes the session cookie.</P>
      </Section>
    </>
  );
}
