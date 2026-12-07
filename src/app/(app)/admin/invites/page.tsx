import { requirePageOwner } from "@/server/auth/guards";
import { listInvites } from "@/server/admin/invites";
import { localDateString } from "@/server/admin/dates";
import { revokeInviteAction } from "@/server/actions/admin";
import { previewIsPrivate } from "@/server/env";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatCount } from "@/lib/format";
import { PageHeader, Notice } from "@/components/ui/misc";
import { Muted, Panel, StatusBadge } from "@/components/admin/ui";
import { DataTable } from "@/components/admin/data-table";
import { InviteForm } from "@/components/admin/invite-form";
import { ActionButton } from "@/components/admin/action-button";

export const metadata = { title: "Admin · Invites" };

export default async function AdminInvitesPage() {
  const owner = await requirePageOwner();
  const tz = owner.timezone;
  const invites = await listInvites(100);
  const active = invites.filter((i) => i.status === "active").length;

  return (
    <>
      <PageHeader eyebrow="Owner dashboard" title="Preview invites" description="Invite codes let people into the private preview. A code is shown once when it's created; only its hash is kept." />
      <div className="flex flex-col gap-4">
        {!previewIsPrivate() ? <Notice tone="info">The preview is open on this server, so invites aren&apos;t needed to get in right now. They still work if the preview becomes private.</Notice> : null}
        <Panel title="New invite">
          <InviteForm minDate={localDateString(new Date(), tz)} timeZone={tz} />
        </Panel>
        <Panel title="Invites" description={`${formatCount(active)} active · latest 100`} flush>
          <DataTable
            caption="Preview invites"
            empty="No invites yet. Create one above."
            columns={[
              { key: "label", label: "Label", primary: true },
              { key: "status", label: "Status" },
              { key: "uses", label: "Uses", align: "right" },
              { key: "expires", label: "Expires" },
              { key: "created", label: "Created" },
              { key: "actions", label: "Actions", align: "right" },
            ]}
            rows={invites.map((i) => ({
              key: i.id,
              cells: {
                label: <span className="break-words">{i.label}</span>,
                status: <StatusBadge status={i.status} label={i.status === "used" ? "Used up" : undefined} />,
                uses: <span className="tabular">{`${formatCount(i.uses)} / ${formatCount(i.maxUses)}`}</span>,
                expires: i.expiresAt ? <span className="tabular">{formatDateTime(i.expiresAt, tz)}</span> : <Muted>Never</Muted>,
                created: (
                  <span className="tabular">
                    {formatDate(i.createdAt, tz)}
                    {i.createdBy ? <span className="block text-xs text-fg-subtle">by {i.createdBy}</span> : null}
                  </span>
                ),
                actions: i.revokedAt ? <Muted>{`Revoked ${formatDate(i.revokedAt, tz)}`}</Muted> : <ActionButton action={revokeInviteAction} input={{ inviteId: i.id }} label="Revoke" confirmLabel="Confirm revoke" variant="danger" />,
              },
            }))}
          />
        </Panel>
      </div>
    </>
  );
}
