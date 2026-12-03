import { NextResponse } from "next/server";
import { isHex, type Hex } from "viem";

import { relayOwnerAction, writeOwnerAudit } from "@/lib/server/owner";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const hits = new Map<string, number[]>();
function allow(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) return false;
  arr.push(now);
  hits.set(key, arr);
  return true;
}

export async function POST(req: Request) {
  const ip = (req.headers.get("x-forwarded-for") ?? "local").split(",")[0].trim();
  if (!allow(`ip:${ip}`, 10, 60_000)) return NextResponse.json({ ok: false, error: "Too many requests. Wait a minute." }, { status: 429 });
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Request is not JSON." }, { status: 400 });
  }
  const action = Number(body.action);
  const params = String(body.params ?? "");
  const signature = String(body.signature ?? "");
  const nonce = String(body.nonce ?? "");
  const deadline = String(body.deadline ?? "");
  if (!Number.isInteger(action) || !isHex(params) || !isHex(signature) || !/^\d{1,78}$/.test(nonce) || !/^\d{1,20}$/.test(deadline))
    return NextResponse.json({ ok: false, error: "Malformed owner action." }, { status: 400 });
  try {
    const r = await relayOwnerAction({ action, params: params as Hex, nonce, deadline, signature: signature as Hex });
    let hcs: Awaited<ReturnType<typeof writeOwnerAudit>> = null;
    if (r.status === "success") {
      try {
        hcs = await writeOwnerAudit({ action, params: params as Hex, nonce, hash: r.hash, logs: r.logs });
      } catch (e) {
        console.error("Owner HCS record failed", e instanceof Error ? e.message : e);
      }
    }
    return NextResponse.json({ ok: r.status === "success", hash: r.hash, hcs });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Relay failed.";
    const short = msg.includes("BadSignature")
      ? "The signature does not belong to the vault owner."
      : msg.includes("NonceUsed")
        ? "This signed action was already used."
        : msg.includes("Expired")
          ? "This signed action expired. Sign again."
          : msg.split("\n")[0].slice(0, 200);
    return NextResponse.json({ ok: false, error: short }, { status: 400 });
  }
}
