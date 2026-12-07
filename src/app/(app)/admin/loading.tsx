import { HeaderSkeleton, LoadingRegion, PanelSkeleton } from "@/components/ui/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading…">
      <HeaderSkeleton />
      <PanelSkeleton lines={4} />
    </LoadingRegion>
  );
}
