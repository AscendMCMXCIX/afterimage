import { HeaderSkeleton, LoadingRegion, PanelSkeleton } from "@/components/ui/skeletons";

/* Any signed-in page while its data arrives: shown the moment a link is pressed. */
export default function Loading() {
  return (
    <LoadingRegion label="Loading…">
      <HeaderSkeleton />
      <PanelSkeleton lines={3} />
    </LoadingRegion>
  );
}
