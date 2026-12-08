import type { Metadata } from "next";
import { GENRES } from "@/engine/genres";
import { redirect } from "next/navigation";
import { pageContext } from "@/server/page-context";
import { getFeatureFlags } from "@/server/settings";
import { usageInLastDay } from "@/server/allowances";
import { PageHeader } from "@/components/ui/misc";
import { CreateFlow } from "@/components/create/create-flow";
import { localWorkOwner } from "@/server/crypto";

export const metadata: Metadata = { title: "Create" };

/** Open to guests (the private-preview gate in proxy.ts still applies). */
export default async function CreatePage() {
  const { user, provider, allowance } = await pageContext();
  const flags = await getFeatureFlags();
  if (!user && !flags.guestMode) redirect("/signin?next=/create");
  const used = user && !allowance.unlimited ? await usageInLastDay({ userId: user.id }, "generate") : null;
  const left = used === null ? null : Math.max(0, allowance.limits.generationsPerDay - used);
  const genreLabels = GENRES.map((g) => g.label.toLowerCase()).sort();
  return (
    <>
      <PageHeader title="Create a playlist" description="Choose what it should sound like and how long it should be. You can edit everything before saving." />
      <CreateFlow signedIn={!!user} owner={user ? localWorkOwner(user.id) : undefined} provider={provider ?? "demo"} maxDurationMinutes={allowance.limits.maxDurationMinutes} genreLabels={genreLabels} generationsLeft={left} engineV2={flags.curationV2} />
    </>
  );
}
