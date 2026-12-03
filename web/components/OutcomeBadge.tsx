export function OutcomeBadge({ outcome }: { outcome?: string | null }) {
  const o = outcome ?? "";
  if (o === "executed") return <span className="badge ok">Executed</span>;
  if (o === "pending_owner_approval") return <span className="badge pending">Waiting for owner</span>;
  if (o === "rejected") return <span className="badge bad">Blocked by vault</span>;
  if (o === "hold") return <span className="badge hold">Hold</span>;
  if (o === "failed") return <span className="badge bad">Failed</span>;
  if (o === "rejected_by_owner") return <span className="badge bad">Rejected by owner</span>;
  if (o === "approved_but_not_executed") return <span className="badge bad">Approved, not executed</span>;
  if (o === "mandate_updated") return <span className="badge info">Mandate updated</span>;
  if (o === "agent_paused") return <span className="badge bad">Agent paused</span>;
  if (o === "agent_resumed") return <span className="badge ok">Agent resumed</span>;
  if (o === "applied") return <span className="badge ok">Applied</span>;
  return <span className="badge info">{o || "Unknown"}</span>;
}
