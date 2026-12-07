import { HeaderSkeleton, LoadingRegion, PanelSkeleton } from "@/components/ui/skeletons";

export default function Loading() {
  return (
    <LoadingRegion label="Loading the create page…">
      <HeaderSkeleton />
      <div className="flex flex-col gap-4">
        <PanelSkeleton lines={1} />
        <PanelSkeleton lines={3} />
      </div>
    </LoadingRegion>
  );
}
