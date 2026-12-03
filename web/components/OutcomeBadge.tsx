export function OutcomeBadge({ outcome }: { outcome?: string | null }) {
  const o = outcome ?? "";
  if (o === "executed") return <span className="badge ok">Executed</span>;
  if (o === "pending_owner_approval") return <span className="badge pending">Waiting for owner</span>;
  if (o === "rejected") return <span className="badge bad">Blocked by vault</span>;
  if (o === "hold") return <span className="badge hold">Hold</span>;
  if (o === "failed") return <span className="badge bad">Failed</span>;
  return <span className="badge info">{o || "Unknown"}</span>;
}
