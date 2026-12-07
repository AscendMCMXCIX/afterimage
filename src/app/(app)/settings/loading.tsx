import { HeaderSkeleton, LoadingRegion, PanelSkeleton } from "@/components/ui/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading your account…">
      <HeaderSkeleton />
      <div className="flex flex-col gap-4">
        <PanelSkeleton lines={2} />
        <PanelSkeleton lines={3} />
      </div>
    </LoadingRegion>
  );
}
