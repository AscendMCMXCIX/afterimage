import type { Metadata } from "next";
import { A, Callout, H3, P, PageTitle, Section, Strong, Table, UL } from "../_components/prose";

export const metadata: Metadata = { title: "Attribution and licences" };

/*
  Direct dependencies and the licence each declares in node_modules/<package>/package.json,
  read on 7 December 2026. Regenerate when package.json changes.
*/
const RUNTIME: [string, string, string, string][] = [
  ["next", "16.5.0", "MIT", "Vercel, Inc."],
  ["react", "19.3.1", "MIT", "Meta Platforms, Inc. and affiliates"],
  ["react-dom", "19.3.1", "MIT", "Meta Platforms, Inc. and affiliates"],
  ["@dnd-kit/core", "6.3.1", "MIT", "Claudéric Demers"],
  ["@dnd-kit/sortable", "10.0.0", "MIT", "Claudéric Demers"],
  ["@dnd-kit/utilities", "3.2.2", "MIT", "Claudéric Demers"],
  ["@fontsource-variable/inter", "5.3.1", "SIL Open Font License 1.1", "The Inter Project Authors (font); Fontsource (packaging)"],
  ["lucide-react", "1.88.0", "ISC (parts MIT, from Feather)", "Lucide Icons and Contributors; Cole Bemis"],
  ["clsx", "2.1.1", "MIT", "Luke Edwards"],
  ["drizzle-orm", "0.45.4", "Apache-2.0", "Drizzle Team (per package.json; no licence file in the package)"],
  ["postgres", "3.4.10", "Unlicense", "Rasmus Porsager"],
  ["zod", "4.6.7", "MIT", "Colin McDonnell"],
  ["server-only", "0.0.1", "MIT", "Not stated in the package"],
  ["@anthropic-ai/sdk", "1.17.0", "Apache-2.0", "Anthropic (installed but never called: AFTERIMAGE uses no paid AI APIs)"],
];

const DEV: [string, string, string][] = [
  ["typescript", "5.9.3", "Apache-2.0"],
  ["tailwindcss, @tailwindcss/postcss", "4.3.5", "MIT"],
  ["eslint", "9.39.5", "MIT"],
  ["eslint-config-next", "16.5.0", "MIT"],
  ["drizzle-kit", "0.31.11", "MIT"],
  ["tsx", "4.23.15", "MIT"],
  ["vitest", "4.1.12", "MIT"],
  ["@playwright/test", "1.63.0", "Apache-2.0"],
  ["@axe-core/playwright", "4.14.1", "MPL-2.0"],
  ["@types/node, @types/react, @types/react-dom", "22.20.7, 19.3.3, 19.3.0", "MIT"],
];

export default function AttributionPage() {
  return (
    <>
      <PageTitle title="Attribution and licences" intro={<p>Where AFTERIMAGE&rsquo;s content and software come from, and the terms they are used under.</p>} />

      <Section id="spotify" title="Spotify">
        <Callout title="AFTERIMAGE is not affiliated with, sponsored by or endorsed by Spotify.">
          <p>AFTERIMAGE is an independent service that uses the Spotify Web API under Spotify&rsquo;s Developer Terms. Spotify and the Spotify logo are trademarks of Spotify AB.</p>
        </Callout>
        <UL>
          <li>Track, artist, album and playlist information, and artwork, shown in AFTERIMAGE come from Spotify and belong to Spotify, its licensors or the rights holders.</li>
          <li>Content from Spotify is shown with Spotify attribution and links back to the matching item on Spotify, so you can listen there.</li>
          <li>Artwork is shown as Spotify serves it: it may be scaled, but it is never cropped, overlaid, blurred or altered. Track and artist information is not edited.</li>
          <li>AFTERIMAGE does not stream or play music.</li>
          <li>
            <Strong>No Spotify content is sent to AI providers or used to train or feed machine-learning or AI models.</Strong>
          </li>
        </UL>
      </Section>

      <Section id="taxonomy" title="Genre taxonomy and recommendations">
        <P>
          AFTERIMAGE&rsquo;s genre taxonomy (genre families, typical energy, vocal character, mood words and neighbouring genres) and its playlist rules are <Strong>original work</Strong> written for AFTERIMAGE. They are general heuristics about genres, not claims about any particular recording. They are not derived from MusicBrainz, Last.fm or other third-party tag data, and they do not use Spotify&rsquo;s former recommendation or audio-feature services.
        </P>
        <P>Where Spotify supplies genre labels for an artist, AFTERIMAGE matches them to its own taxonomy. Those labels remain Spotify content and are handled like other Spotify metadata.</P>
      </Section>

      <Section id="open-music-data" title="Open music data (MusicBrainz and ListenBrainz)">
        <P>When the owner switches on the newer playlist engine, AFTERIMAGE chooses music using open data from the MetaBrainz Foundation&rsquo;s projects, and uses Spotify only to find and save the chosen tracks.</P>
        <UL>
          <li>
            <Strong>MusicBrainz</Strong> (<A href="https://musicbrainz.org">musicbrainz.org</A>): artists, recordings, release years and ISRCs. Its core data is in the public domain (<A href="https://creativecommons.org/publicdomain/zero/1.0/">CC0</A>).
          </li>
          <li>
            <Strong>MusicBrainz genre tags</Strong> are licensed under <A href="https://creativecommons.org/licenses/by-nc-sa/3.0/">CC BY-NC-SA 3.0</A>. AFTERIMAGE is free and non-commercial. It maps the tags to its own genre list and weights them; that is the only change made, and nothing derived from them is offered for others to reuse.
          </li>
          <li>
            <Strong>ListenBrainz</Strong> (<A href="https://listenbrainz.org">listenbrainz.org</A>): which artists listeners play together, and how many people listen to a recording. Used as independent popularity and similarity, never Spotify&rsquo;s.
          </li>
          <li>Fetched data is cached with its source, licence and fetch date, and refreshed or removed after a set time.</li>
          <li>MusicBrainz and ListenBrainz are not affiliated with AFTERIMAGE and do not endorse it.</li>
        </UL>
      </Section>

      <Section id="software" title="Open-source software">
        <P>AFTERIMAGE is built with open-source software. We are grateful to its authors. The direct dependencies and the licence each declares are listed below; each package includes its full licence text, and many include further components under their own licences.</P>
        <H3>Included in the running service</H3>
        <Table caption="Runtime dependencies" head={["Package", "Version", "Licence", "Copyright holder"]} rows={RUNTIME.map(([n, v, l, c]) => [<code key={n} className="font-mono text-xs">{n}</code>, v, l, c])} />
        <H3>Used to build and test (not shipped)</H3>
        <Table caption="Development dependencies" head={["Package", "Version", "Licence"]} rows={DEV.map(([n, v, l]) => [<code key={n} className="font-mono text-xs">{n}</code>, v, l])} />
        <H3>Licence notes</H3>
        <UL>
          <li>
            <Strong>MIT, ISC, Apache-2.0:</Strong> permissive licences that require keeping the copyright and licence notice (and, for Apache-2.0, any NOTICE file) with copies of the software.
          </li>
          <li>
            <Strong>SIL Open Font License 1.1 (Inter):</Strong> the font may be used, bundled and served freely, but not sold on its own; the copyright notice and licence must accompany it. Full text: <A href="https://openfontlicense.org/open-font-license-official-text/">openfontlicense.org</A>.
          </li>
          <li>
            <Strong>Unlicense (postgres):</Strong> dedicated to the public domain.
          </li>
          <li>
            <Strong>MPL-2.0 (@axe-core/playwright):</Strong> used only in automated accessibility tests; not distributed to users.
          </li>
        </UL>
      </Section>
    </>
  );
}
