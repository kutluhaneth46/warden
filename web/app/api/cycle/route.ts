import { NextResponse } from "next/server";
import { runAgentCycle, type DemoMode } from "@/lib/server/cycle";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const hits: number[] = [];
function allow() {
  const now = Date.now();
  while (hits.length && now - hits[0] > 60_000) hits.shift();
  if (hits.length >= 6) return false;
  hits.push(now);
  return true;
}

export async function POST(req: Request) {
  if (!allow()) return NextResponse.json({ ok: false, error: "The agent is busy. Try again in a minute." }, { status: 429 });
  let mode: DemoMode = "normal";
  try {
    const b = (await req.json()) as { mode?: string };
    if (b.mode === "over_cap" || b.mode === "needs_approval" || b.mode === "small_buy") mode = b.mode;
  } catch {
    // default mode
  }
  try {
    const r = await runAgentCycle(mode);
    return NextResponse.json(r, { status: r.ok ? 200 : 503 });
  } catch (e) {
    const msg = e instanceof Error ? e.message.split("\n")[0].slice(0, 200) : "Agent cycle failed.";
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
