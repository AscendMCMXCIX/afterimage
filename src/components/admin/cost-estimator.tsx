"use client";

import { useId, useMemo, useState } from "react";
import { COHORT_LABEL, DEFAULT_ASSUMPTIONS, assumptionNotes, breakEven, cohortCosts, estimateMonthly, formatAud, formatHours, formatUsd, type CostInputs } from "@/lib/costs";
import { formatBytes, formatCount } from "@/lib/format";
import { Input, Label } from "@/components/ui/field";
import { Badge, Notice } from "@/components/ui/misc";
import { DataTable } from "./data-table";
import { KeyValues, Panel } from "./ui";

/** Operating-cost estimate from the last 30 days of usage. Recomputed in the browser as inputs change. */
export function CostEstimator({ inputs }: { inputs: CostInputs }) {
  const id = useId();
  const [price, setPrice] = useState("5");
  const [intl, setIntl] = useState("25");
  const [rate, setRate] = useState(String(DEFAULT_ASSUMPTIONS.usdPerAud));

  const assumptions = useMemo(() => {
    const share = Number(intl);
    const r = Number(rate);
    return {
      ...DEFAULT_ASSUMPTIONS,
      internationalShare: Number.isFinite(share) ? Math.min(100, Math.max(0, share)) / 100 : DEFAULT_ASSUMPTIONS.internationalShare,
      usdPerAud: Number.isFinite(r) && r > 0 && r < 5 ? r : DEFAULT_ASSUMPTIONS.usdPerAud,
    };
  }, [intl, rate]);
  const priceAud = Number(price);
  const priceValid = Number.isFinite(priceAud) && priceAud > 0 && priceAud <= 1000;

  const est = useMemo(() => estimateMonthly(inputs, assumptions), [inputs, assumptions]);
  const cohorts = useMemo(() => cohortCosts(inputs, assumptions), [inputs, assumptions]);
  const be = useMemo(() => (priceValid ? breakEven(inputs, priceAud, assumptions) : null), [inputs, priceAud, priceValid, assumptions]);
  const notes = useMemo(() => assumptionNotes(assumptions), [assumptions]);

  const cpuPct = est.free.cpuHoursLimit > 0 ? Math.min(100, (est.cpuHours / est.free.cpuHoursLimit) * 100) : 0;
  const dbPct = est.free.dbBytesLimit > 0 ? Math.min(100, (inputs.dbSizeBytes / est.free.dbBytesLimit) * 100) : 0;

  return (
    <div className="flex flex-col gap-4">
      <Notice tone="info" title="Estimates, not quotes">
        Built from published list prices and assumed compute per action (listed below). Check the providers&apos; pricing pages before deciding anything that costs money.
      </Notice>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="Now: free tiers" description="Vercel Hobby, Supabase Free, Spotify API" actions={<Badge tone={est.free.overCpu || est.free.overDb ? "warn" : "good"}>{est.free.overCpu || est.free.overDb ? "Over a limit" : "Within limits"}</Badge>}>
          <p className="tabular text-2xl font-semibold text-fg">
            {formatUsd(est.free.totalUsd)} <span className="text-sm font-normal text-fg-subtle">a month</span>
          </p>
          <div className="mt-4 flex flex-col gap-3">
            <Meter label="Active CPU (estimated)" value={`${formatHours(est.cpuHours)} of ${formatHours(est.free.cpuHoursLimit)}`} pct={cpuPct} over={est.free.overCpu} />
            <Meter label="Database size" value={`${formatBytes(inputs.dbSizeBytes)} of ${formatBytes(est.free.dbBytesLimit)}`} pct={dbPct} over={est.free.overDb} />
          </div>
          <p className="mt-4 text-xs text-fg-subtle">Hobby is for non-commercial use: charging subscribers needs the paid stack.</p>
        </Panel>

        <Panel title="Paid launch stack" description="Projected from the last 30 days of usage">
          <p className="tabular text-2xl font-semibold text-fg">
            {formatUsd(est.launch.totalUsd)} <span className="text-sm font-normal text-fg-subtle">a month (estimate)</span>
          </p>
          <ul className="mt-4 divide-y divide-border">
            {est.launch.lines.map((l) => (
              <li key={l.label} className="flex items-baseline justify-between gap-4 py-2 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  <span className="block text-sm text-fg">{l.label}</span>
                  <span className="block text-xs text-fg-subtle">{l.note}</span>
                </span>
                <span className="tabular shrink-0 text-sm text-fg">{formatUsd(l.usd)}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>

      <Panel title="Cost per person by cohort" description="Paid stack, per month: compute at the on-demand rate plus an equal share of the fixed cost" flush>
        <DataTable
          caption="Estimated monthly cost per person by cohort"
          columns={[
            { key: "cohort", label: "Cohort", primary: true },
            { key: "users", label: "Active (30 days)", align: "right" },
            { key: "usage", label: "Compute / person", align: "right" },
            { key: "shared", label: "Fixed share / person", align: "right" },
            { key: "total", label: "Total / person", align: "right" },
          ]}
          rows={cohorts.map((c) => ({
            key: c.cohort,
            cells: {
              cohort: COHORT_LABEL[c.cohort],
              users: <span className="tabular">{formatCount(c.users)}</span>,
              usage: <span className="tabular">{c.usageUsdPerUser === null ? "—" : formatUsd(c.usageUsdPerUser, 3)}</span>,
              shared: <span className="tabular">{c.sharedUsdPerUser === null ? "—" : formatUsd(c.sharedUsdPerUser)}</span>,
              total: <span className="tabular text-fg">{c.totalUsdPerUser === null ? "—" : formatUsd(c.totalUsdPerUser)}</span>,
            },
          }))}
        />
      </Panel>

      <Panel title="Break-even" description="Paying subscribers needed to cover the paid stack">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <Label htmlFor={`${id}-price`} hint="A$ a month">
              Price
            </Label>
            <Input id={`${id}-price`} type="number" inputMode="decimal" min={0.5} max={1000} step={0.5} value={price} onChange={(e) => setPrice(e.target.value)} className="tabular" />
          </div>
          <div>
            <Label htmlFor={`${id}-intl`} hint="%">
              International cards
            </Label>
            <Input id={`${id}-intl`} type="number" inputMode="numeric" min={0} max={100} step={5} value={intl} onChange={(e) => setIntl(e.target.value)} className="tabular" />
          </div>
          <div>
            <Label htmlFor={`${id}-rate`} hint="US$ per A$1">
              Exchange rate
            </Label>
            <Input id={`${id}-rate`} type="number" inputMode="decimal" min={0.3} max={1.5} step={0.01} value={rate} onChange={(e) => setRate(e.target.value)} className="tabular" />
          </div>
        </div>
        <div className="mt-5">
          {be ? (
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
              <div className="panel-inset p-4">
                <p className="label-text">Subscribers needed</p>
                <p className="tabular mt-1.5 text-3xl font-semibold text-fg">{be.subscribers === null ? "Never" : formatCount(be.subscribers)}</p>
                <p className="mt-1 text-xs text-fg-subtle">{be.subscribers === null ? "At this price the fees and compute cost more than a subscription brings in." : `at ${formatAud(be.priceAud)} a month`}</p>
              </div>
              <KeyValues
                items={[
                  { label: "Stripe fee per charge", value: <span className="tabular">{formatAud(be.feeAud)}</span> },
                  { label: "Net per subscriber", value: <span className="tabular">{`${formatAud(be.netAud)} ≈ ${formatUsd(be.netUsd)}`}</span> },
                  { label: "Compute per subscriber", value: <span className="tabular">{formatUsd(be.marginalUsd, 3)}</span> },
                  { label: "Monthly cost to cover", value: <span className="tabular">{formatUsd(be.monthlyCostUsd)}</span> },
                ]}
              />
            </div>
          ) : (
            <Notice tone="warn">Enter a monthly price above A$0.</Notice>
          )}
        </div>
      </Panel>

      <Panel title="Assumptions">
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm text-fg-muted marker:text-fg-subtle">
          {notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function Meter({ label, value, pct, over }: { label: string; value: string; pct: number; over: boolean }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="text-fg-muted">{label}</span>
        <span className={over ? "tabular text-warn" : "tabular text-fg"}>{value}</span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3" role="presentation">
        <div className={over ? "h-full bg-warn" : "h-full bg-fg-subtle"} style={{ width: `${Math.max(pct > 0 ? 2 : 0, pct)}%` }} />
      </div>
    </div>
  );
}
