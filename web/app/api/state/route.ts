import { NextResponse } from "next/server";
import { readVaultState } from "@/lib/state";
import { fetchMarket } from "@/lib/market";
import { decide } from "@/lib/strategy";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [vault, market] = await Promise.all([readVaultState(), fetchMarket()]);
    const H = 100_000_000n;
    const preview = decide({
      priceUsd: market.priceUsd,
      hourlyCloses: market.hourly.map((c) => c.close),
      perTradeCapTinybar: vault ? BigInt(vault.perTradeCap) : 20n * H,
      dailyRemainingTinybar: vault ? BigInt(vault.dailyRemaining) : 50n * H,
      vaultHbarTinybar: vault ? BigInt(vault.vaultHbar) : 300n * H,
      vaultWusdUnits: vault ? BigInt(vault.vaultWusd) : 0n,
      poolReserveHbarTinybar: vault ? BigInt(vault.poolReserveHbar) : 2000n * H,
      poolReserveWusdUnits: vault ? BigInt(vault.poolReserveWusd) : 100_000_000n,
    });
    return NextResponse.json({
      ok: true,
      vault,
      market,
      preview: {
        action: preview.action,
        reasoning: preview.reasoning,
        referenceUsd: preview.referenceUsd,
        deviationBps: preview.deviationBps,
        volatilityBps: preview.volatilityBps,
        amountIn: preview.amountIn.toString(),
        side: preview.side,
      },
    });
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
