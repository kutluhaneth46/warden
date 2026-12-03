// The HCS audit trail. Every agent decision, its live inputs, its reasoning and the vault outcome
// are written as one JSON message to a Hedera Consensus Service topic. Anyone can read the topic
// on the mirror node or on HashScan and replay exactly why the agent acted.
import {
  Client,
  PrivateKey,
  AccountId,
  TopicCreateTransaction,
  TopicMessageSubmitTransaction,
} from "@hiero-ledger/sdk";
import { ToolDiscovery, AgentMode, type Tool } from "@hashgraph/hedera-agent-kit";
import { coreConsensusPlugin } from "@hashgraph/hedera-agent-kit/plugins";

export interface AuditRecord {
  app: "warden";
  v: 1;
  type: "decision" | "owner_action" | "setup";
  time: string;
  decisionId: string;
  agent?: string;
  vault?: string;
  inputs?: Record<string, unknown>;
  decision?: Record<string, unknown>;
  reasoning?: string;
  result?: Record<string, unknown>;
}

export function testnetClient(accountId: string, key: PrivateKey): Client {
  const client = Client.forTestnet();
  client.setOperator(AccountId.fromString(accountId), key);
  return client;
}

export async function createAuditTopic(client: Client, submitKey?: PrivateKey): Promise<string> {
  const tx = new TopicCreateTransaction().setTopicMemo("Warden decision audit trail");
  if (submitKey) tx.setSubmitKey(submitKey.publicKey);
  const resp = await tx.execute(client);
  const receipt = await resp.getReceipt(client);
  if (!receipt.topicId) throw new Error("Topic creation failed");
  return receipt.topicId.toString();
}

/// Hedera Agent Kit consensus tool, loaded once. The audit trail is written through the kit's
/// `submit_topic_message_tool` so the agent's Hedera actions go through the official agent toolkit.
let submitTool: Tool | null = null;
function getSubmitTool(): Tool {
  if (!submitTool) {
    const tools = new ToolDiscovery([coreConsensusPlugin]).getAllTools({ mode: AgentMode.AUTONOMOUS });
    const t = tools.find((x) => x.method === "submit_topic_message_tool");
    if (!t) throw new Error("Hedera Agent Kit submit_topic_message_tool not found");
    submitTool = t;
  }
  return submitTool;
}

export async function submitAudit(client: Client, topicId: string, record: AuditRecord) {
  const message = JSON.stringify(record);
  const result = await getSubmitTool().execute(client, { mode: AgentMode.AUTONOMOUS }, { topicId, message });
  const raw = (result?.raw ?? result) as Record<string, unknown>;
  const txId = String(raw.transactionId ?? "");
  return {
    status: String(raw.status ?? raw.transactionStatus ?? "UNKNOWN"),
    transactionId: txId,
    sequenceNumber: raw.topicSequenceNumber != null ? String(raw.topicSequenceNumber) : null,
    via: "hedera-agent-kit:submit_topic_message_tool",
  };
}

export interface MirrorTopicMessage {
  sequence_number: number;
  consensus_timestamp: string;
  message: string; // base64
  payer_account_id: string;
  chunk_info?: { initial_transaction_id: { account_id: string; transaction_valid_start: string }; number: number; total: number } | null;
}

export async function readAuditTopic(topicId: string, limit = 100): Promise<(AuditRecord & { sequence: number; consensusTimestamp: string })[]> {
  const url = `https://testnet.mirrornode.hedera.com/api/v1/topics/${topicId}/messages?limit=${limit}&order=asc`;
  const res = await fetch(url);
  if (!res.ok) return [];
  const j = (await res.json()) as { messages: MirrorTopicMessage[] };
  // HCS splits messages over 1024 bytes into chunks. Reassemble chunks that share an initial transaction id.
  const groups = new Map<string, { parts: { n: number; bytes: Buffer }[]; sequence: number; ts: string; payer: string }>();
  for (const m of j.messages ?? []) {
    const ci = m.chunk_info;
    const key = ci ? `${ci.initial_transaction_id.account_id}@${ci.initial_transaction_id.transaction_valid_start}` : `seq-${m.sequence_number}`;
    const g = groups.get(key) ?? { parts: [], sequence: m.sequence_number, ts: m.consensus_timestamp, payer: m.payer_account_id };
    g.parts.push({ n: ci?.number ?? 1, bytes: Buffer.from(m.message, "base64") });
    g.sequence = Math.min(g.sequence, m.sequence_number);
    groups.set(key, g);
  }
  // Resolve the HCS submit transaction for each record so the dashboard can link it on HashScan.
  const txIds = await Promise.all(
    [...groups.values()].map(async (g) => {
      try {
        const r = await fetch(`https://testnet.mirrornode.hedera.com/api/v1/transactions?timestamp=${g.ts}`);
        if (!r.ok) return null;
        const j = (await r.json()) as { transactions: { transaction_id: string; name: string }[] };
        return j.transactions.find((t) => t.name === "CONSENSUSSUBMITMESSAGE")?.transaction_id ?? null;
      } catch {
        return null;
      }
    }),
  );
  const out: (AuditRecord & { sequence: number; consensusTimestamp: string; hcsTransactionId: string | null })[] = [];
  let i = 0;
  for (const g of groups.values()) {
    const hcsTransactionId = txIds[i++];
    try {
      const text = Buffer.concat(g.parts.sort((a, b) => a.n - b.n).map((p) => p.bytes)).toString("utf8");
      const rec = JSON.parse(text) as AuditRecord;
      out.push({ ...rec, sequence: g.sequence, consensusTimestamp: g.ts, hcsTransactionId });
    } catch {
      // ignore messages that are not Warden records
    }
  }
  return out.sort((a, b) => b.sequence - a.sequence);
}

export function hashscanTopic(topicId: string) {
  return `https://hashscan.io/testnet/topic/${topicId}`;
}

/// Mirror node transaction ids use 0.0.x-seconds-nanos. HashScan accepts that form.
export function hashscanTx(txId: string) {
  const m = txId.match(/^(0\.0\.\d+)@(\d+)\.(\d+)$/);
  const id = m ? `${m[1]}-${m[2]}-${m[3]}` : txId;
  return `https://hashscan.io/testnet/transaction/${id}`;
}
