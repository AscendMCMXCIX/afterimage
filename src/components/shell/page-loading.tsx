import { HeaderSkeleton, LoadingRegion, PanelSkeleton, RowsSkeleton } from "@/components/ui/skeletons";
import { PlaylistLoading } from "@/components/playlist/playlist-loading";

/*
  The loading screen for a page, in the shape of that page, shown by OpeningBoundary the moment a
  navigation or playlist link is pressed. Deliberately not loading.tsx: once a Suspense fallback
  has been shown, React holds the real page back until at least 300 ms after it appeared, which
  made pages that arrived in about 100 ms appear at about 400 ms. As ordinary state, this screen
  gives way the moment the page arrives (src/app/loading-boundaries.test.ts keeps it that way).
*/
export function PageLoading({ path, known }: { path: string; known?: { name: string; summary?: string } }) {
  if (/^\/playlists\/[^/]+/.test(path)) return <PlaylistLoading known={known} />;
  if (path === "/playlists")
    return (
      <LoadingRegion label="Loading your playlists…">
        <HeaderSkeleton withActions />
        <RowsSkeleton rows={6} />
      </LoadingRegion>
    );
  if (path === "/import")
    return (
      <LoadingRegion label="Loading your Spotify playlists…">
        <HeaderSkeleton />
        <RowsSkeleton rows={6} />
      </LoadingRegion>
    );
  if (path === "/create")
    return (
      <LoadingRegion label="Loading the create page…">
        <HeaderSkeleton />
        <div className="flex flex-col gap-4">
          <PanelSkeleton lines={1} />
          <PanelSkeleton lines={3} />
        </div>
      </LoadingRegion>
    );
  if (path === "/settings")
    return (
      <LoadingRegion label="Loading your account…">
        <HeaderSkeleton />
        <div className="flex flex-col gap-4">
          <PanelSkeleton lines={2} />
          <PanelSkeleton lines={3} />
        </div>
      </LoadingRegion>
    );
  return (
    <LoadingRegion label="Loading…">
      <HeaderSkeleton />
      <PanelSkeleton lines={path.startsWith("/admin") ? 4 : 3} />
    </LoadingRegion>
  );
}
