// Tebak — Solana connection + pm-AMM client factories.
//
// The `ws` transport used by @solana/web3.js for confirmations does not work
// in some sandboxed environments (and can be flaky on public devnet), so
// confirmations are done by polling getSignatureStatuses over HTTPS instead
// — the same workaround the 29 Nov smoke test verified on-chain. The patch
// is transport-level only and changes no transaction semantics.
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { Connection, Keypair } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { MUSDC_MINT, PROGRAM_ID, RPC_URL, assertDevnet } from "./config";

let confirmPatched = false;

export function patchConfirm(connection: Connection): void {
  if (confirmPatched) return;
  confirmPatched = true;
  const proto = Connection.prototype as unknown as Record<string, unknown>;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  proto.confirmTransaction = async function (
    this: Connection,
    strategy: string | { signature: string },
  ) {
    const signature =
      typeof strategy === "string" ? strategy : strategy.signature;
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      const { value } = await this.getSignatureStatuses([signature], {
        searchTransactionHistory: true,
      });
      const st = value && value[0];
      if (st) {
        if (st.err) {
          return { context: { slot: st.slot }, value: { err: st.err } };
        }
        if (
          st.confirmationStatus === "confirmed" ||
          st.confirmationStatus === "finalized"
        ) {
          return { context: { slot: st.slot }, value: { err: null } };
        }
      }
      await sleep(1000);
    }
    throw new Error(
      `Transaction ${signature} was not confirmed in 90 seconds (HTTPS poll)`,
    );
  };
}

export function getConnection(): Connection {
  assertDevnet(RPC_URL, MUSDC_MINT);
  const conn = new Connection(RPC_URL, "confirmed");
  patchConfirm(conn);
  return conn;
}

/** Read-only client (no signing) — market list, prices, quotes. */
export function getReadOnlyClient(connection: Connection): PmAmmClient {
  return PmAmmClient.readOnly(connection, PROGRAM_ID, MUSDC_MINT);
}

/** Signing client for a local Keypair (burner wallet). */
export function getSigningClient(
  connection: Connection,
  keypair: Keypair,
): PmAmmClient {
  const provider = new AnchorProvider(connection, new Wallet(keypair), {
    commitment: "confirmed",
  });
  return PmAmmClient.fromProvider(provider, PROGRAM_ID, MUSDC_MINT);
}
