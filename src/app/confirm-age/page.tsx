import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/auth/session";
import { safeNext } from "@/lib/safe-next";
import { Standalone } from "@/components/shell/standalone";
import { ConfirmAgeForm } from "./confirm-age-form";

export const metadata: Metadata = { title: "Confirm your age" };

/*
  For accounts created before the age confirmation existed (Terms §2): they confirm once. Every
  member page sends an unconfirmed account here (requirePageUser), and member actions refuse it.
*/
export default async function ConfirmAgePage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next ?? null, "/");
  const user = await getCurrentUser();
  if (!user) redirect(`/signin?next=${encodeURIComponent(next)}`);
  if (user.ageConfirmedAt) redirect(next);
  return (
    <Standalone>
      <h1 className="text-xl font-semibold tracking-tight text-fg">Confirm your age</h1>
      <p className="mt-2 text-sm text-fg-subtle">AFTERIMAGE is for people aged 16 and over. Please confirm once to keep using your account.</p>
      <ConfirmAgeForm next={next} />
    </Standalone>
  );
}
