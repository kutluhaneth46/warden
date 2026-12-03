import { NextResponse } from "next/server";
import { readAuditTopic } from "@/lib/audit";
import { DEPLOYMENT } from "@/lib/config";
import { readVaultState } from "@/lib/state";

export const dynamic = "force-dynamic";

export async function GET() {
  let topic = DEPLOYMENT.auditTopicId;
  if (!topic) {
    try {
      topic = (await readVaultState())?.auditTopicId ?? "";
    } catch {
      topic = "";
    }
  }
  if (!topic) return NextResponse.json({ ok: true, topicId: null, records: [] });
  const records = await readAuditTopic(topic, 100);
  return NextResponse.json({ ok: true, topicId: topic, records });
}
