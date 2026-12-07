import type { Metadata } from "next";
import { GENRES } from "@/engine/genres";
import { redirect } from "next/navigation";
import { pageContext } from "@/server/page-context";
import { getFeatureFlags } from "@/server/settings";
import { usageInLastDay } from "@/server/entitlements";
import { PageHeader } from "@/components/ui/misc";
import { CreateFlow } from "@/components/create/create-flow";

export const metadata: Metadata = { title: "Create" };

/** Open to guests (the private-preview gate in proxy.ts still applies). */
export default async function CreatePage() {
  const { user, provider, entitlement } = await pageContext();
  if (!user && !(await getFeatureFlags()).guestMode) redirect("/signin?next=/create");
  const used = user && !entitlement.unlimited ? await usageInLastDay({ userId: user.id }, "generate") : null;
  const left = used === null ? null : Math.max(0, entitlement.limits.generationsPerDay - used);
  const genreLabels = GENRES.map((g) => g.label.toLowerCase()).sort();
  return (
    <>
      <PageHeader title="Create a playlist" description="Choose what it should sound like and how long it should be. You can edit everything before saving." />
      <CreateFlow signedIn={!!user} provider={provider ?? "demo"} maxDurationMinutes={entitlement.limits.maxDurationMinutes} genreLabels={genreLabels} generationsLeft={left} />
    </>
  );
}
