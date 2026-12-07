import { requirePageOwner } from "@/server/auth/guards";
import { AI_BUDGET_MAX_USD, getFeatureFlags, getUsageLimitSettings, LIMIT_RANGES } from "@/server/settings";
import { anthropicConfigured } from "@/server/env";
import { aiSpendToday } from "@/server/curation/ai-budget";
import { resetUsageLimitsAction } from "@/server/actions/admin";
import { DEFAULT_LIMITS } from "@/lib/limits";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { Panel } from "@/components/admin/ui";
import { FlagsForm } from "@/components/admin/flags-form";
import { UsageLimitsForm } from "@/components/admin/usage-limits-form";
import { ActionButton } from "@/components/admin/action-button";
import { inactiveAccountCounts, INACTIVE_DAYS, NOTICE_DAYS } from "@/server/inactive-accounts";
import { formatCount, formatUsd } from "@/lib/format";

export const metadata = { title: "Admin · Settings" };

export default async function AdminSettingsPage() {
  const owner = await requirePageOwner();
  const [flags, limits, inactive, aiSpend] = await Promise.all([getFeatureFlags(), getUsageLimitSettings(), inactiveAccountCounts(), aiSpendToday()]);
  const overridden = Object.keys(limits.overrides).length > 0;

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Settings" description="Feature switches and usage limits. Changes apply at once and are recorded in the audit log." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex flex-col gap-4">
          <Panel title="Features">
            <FlagsForm initial={flags} aiKeyConfigured={anthropicConfigured()} aiBudgetMax={AI_BUDGET_MAX_USD} />
            {flags.aiInterpreter || aiSpend.calls > 0 ? (
              <p className="mt-3 text-sm text-fg-muted" data-testid="ai-spend">
                AI reading today (UTC): <span className="tabular text-fg">{formatUsd(aiSpend.usd)}</span> of {formatUsd(flags.aiDailyBudgetUsd)}, {formatCount(aiSpend.calls)} {aiSpend.calls === 1 ? "call" : "calls"}.
              </p>
            ) : null}
          </Panel>
          <Panel title="Inactive accounts" description={`Unused for ${formatCount(INACTIVE_DAYS)} days: scheduled; deleted ${formatCount(NOTICE_DAYS)} days later unless used again.`}>
            <p className="text-sm text-fg-muted">
              <span className="tabular text-fg">{formatCount(inactive.scheduled)}</span> scheduled for deletion, <span className="tabular text-fg">{formatCount(inactive.dueWithinWeek)}</span> due within a week.
              {flags.inactiveDeletion ? "" : " Deletion is switched off."}
            </p>
          </Panel>
        </div>
        <Panel
          title="Usage limits"
          description={overridden ? `Custom limits${limits.updatedAt ? `, changed ${formatDateTime(limits.updatedAt, owner.timezone)}` : ""}` : "Using the defaults. Every member has the same limits; they protect the platform and the shared Spotify allowance."}
          actions={overridden ? <ActionButton action={resetUsageLimitsAction} input={{ confirm: true }} label="Reset to defaults" confirmLabel="Confirm reset" variant="ghost" /> : undefined}
        >
          <UsageLimitsForm limits={limits.limits} defaults={DEFAULT_LIMITS} ranges={LIMIT_RANGES} />
        </Panel>
      </div>
    </>
  );
}
