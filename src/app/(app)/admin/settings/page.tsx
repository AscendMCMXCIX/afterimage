import { requirePageOwner } from "@/server/auth/guards";
import { getFeatureFlags, getPlanLimitSettings, LIMIT_RANGES } from "@/server/settings";
import { resetPlanLimitsAction } from "@/server/actions/admin";
import { DEFAULT_LIMITS } from "@/lib/plans";
import { formatDateTime } from "@/lib/format";
import { PageHeader } from "@/components/ui/misc";
import { Panel } from "@/components/admin/ui";
import { FlagsForm } from "@/components/admin/flags-form";
import { PlanLimitsForm } from "@/components/admin/plan-limits-form";
import { ActionButton } from "@/components/admin/action-button";
import { inactiveAccountCounts, INACTIVE_DAYS, NOTICE_DAYS } from "@/server/inactive-accounts";
import { formatCount } from "@/lib/format";

export const metadata = { title: "Admin · Settings" };

export default async function AdminSettingsPage() {
  const owner = await requirePageOwner();
  const [flags, limits, inactive] = await Promise.all([getFeatureFlags(), getPlanLimitSettings(), inactiveAccountCounts()]);
  const overridden = Object.keys(limits.overrides).length > 0;

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Settings" description="Feature switches and plan limits. Changes apply at once and are recorded in the audit log." />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="flex flex-col gap-4">
          <Panel title="Features">
            <FlagsForm initial={flags} />
          </Panel>
          <Panel title="Inactive accounts" description={`Unused for ${formatCount(INACTIVE_DAYS)} days: scheduled; deleted ${formatCount(NOTICE_DAYS)} days later unless used again.`}>
            <p className="text-sm text-fg-muted">
              <span className="tabular text-fg">{formatCount(inactive.scheduled)}</span> scheduled for deletion, <span className="tabular text-fg">{formatCount(inactive.dueWithinWeek)}</span> due within a week.
              {flags.inactiveDeletion ? "" : " Deletion is switched off."}
            </p>
          </Panel>
        </div>
        <Panel
          title="Plan limits"
          description={overridden ? `Custom limits${limits.updatedAt ? `, changed ${formatDateTime(limits.updatedAt, owner.timezone)}` : ""}` : "Using the defaults"}
          actions={overridden ? <ActionButton action={resetPlanLimitsAction} input={{ confirm: true }} label="Reset to defaults" confirmLabel="Confirm reset" variant="ghost" /> : undefined}
        >
          <PlanLimitsForm limits={limits.limits} defaults={DEFAULT_LIMITS} ranges={LIMIT_RANGES} />
        </Panel>
      </div>
    </>
  );
}
