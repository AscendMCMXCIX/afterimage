import { ownedPlaylistForPage } from "./owned";

/*
  Checks ownership before the loading screen streams, so another member's playlist answers 404
  (a check inside the page would run after a 200 had already been sent). The page checks again
  itself (cached for the request): a layout's check alone doesn't protect a page.
*/
export default async function PlaylistLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  await ownedPlaylistForPage((await params).id);
  return children;
}
