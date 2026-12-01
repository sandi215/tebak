// Tebak — browser polyfills. MUST be imported first, before any other
// module (ESM imports are hoisted, so setting globalThis.Buffer at the top
// of main.ts would be too late). The pm-AMM SDK / Anchor / web3.js need a
// Node-style Buffer in the browser.
import { Buffer } from "buffer";

if (!(globalThis as unknown as { Buffer?: unknown }).Buffer) {
  (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
}
// Some Solana libs also look for a Node-style `global`.
(globalThis as unknown as { global?: unknown }).global ??= globalThis;
