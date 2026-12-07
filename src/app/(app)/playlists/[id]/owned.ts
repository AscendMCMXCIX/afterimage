import "server-only";
import { cache } from "react";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/server/auth/guards";
import { getOwnedPlaylist, NotFoundError } from "@/server/playlists";
import { uuid } from "@/lib/validation";

/**
 * The signed-in member and their playlist, or the not-found page. Run by the playlist's layout,
 * which sits above its loading screen, so a playlist that isn't theirs is refused with a real 404
 * before anything streams; the page calls it again and gets the same answer from this request's
 * cache (one query).
 */
export const ownedPlaylistForPage = cache(async (id: string) => {
  const user = await requirePageUser(`/playlists/${id}`);
  if (!uuid.safeParse(id).success) notFound();
  try {
    return { user, playlist: await getOwnedPlaylist(user.id, id) };
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
});
