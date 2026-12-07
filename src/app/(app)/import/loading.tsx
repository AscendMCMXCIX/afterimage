import { HeaderSkeleton, LoadingRegion, RowsSkeleton } from "@/components/ui/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading your Spotify playlists…">
      <HeaderSkeleton />
      <RowsSkeleton rows={6} />
    </LoadingRegion>
  );
}
