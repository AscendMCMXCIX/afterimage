import { Badge } from "@/components/ui/misc";

export type AdminPlanId = "owner" | "pro_billing" | "pro_complimentary" | "free";

export function PlanBadge({ plan }: { plan: AdminPlanId }) {
  if (plan === "owner") return <Badge tone="accent">Owner</Badge>;
  if (plan === "pro_billing") return <Badge tone="good">Pro · billing</Badge>;
  if (plan === "pro_complimentary") return <Badge tone="info">Pro · complimentary</Badge>;
  return <Badge>Free</Badge>;
}
