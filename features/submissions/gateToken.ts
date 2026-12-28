import "server-only";

import { createHmac, randomUUID } from "node:crypto";

// Database submission gate token (PROPOSED design, see
// docs/PUBLIC_SUBMISSION_SECURITY.md and supabase/proposals/). Minted by the
// server only after CAPTCHA and rate limiting have passed, sent to the
// database in the same request through a submit_* RPC, and never to the
// browser. The database checks the signature, the action, the expiry
// (≤ 120 s) and single use.
//
//   v1.<key_id>.<action>.<expires_unix>.<nonce_uuid>.<hmac_sha256_hex>
//
// The same key bytes are stored in private.submission_gate_keys in the
// database. SUBMISSION_GATE_KEY is hex (≥ 32 bytes).

export type GateAction = "contact" | "booking" | "resource_enquiry";
export type GateKey = { keyId: string; key: Buffer };

export const GATE_LIFETIME_SECONDS = 60;

export function readGateKey(env: Record<string, string | undefined>): GateKey | null | "invalid" {
  const keyId = env.SUBMISSION_GATE_KEY_ID?.trim();
  const hex = env.SUBMISSION_GATE_KEY?.trim();
  if (!keyId && !hex) return null;
  if (!keyId || !hex || !/^[a-z0-9]{1,16}$/.test(keyId) || !/^(?:[0-9a-fA-F]{2}){32,}$/.test(hex)) return "invalid";
  return { keyId, key: Buffer.from(hex, "hex") };
}

export function mintGateToken(
  gateKey: GateKey,
  action: GateAction,
  options: { nowSeconds?: number; nonce?: string } = {},
): string {
  const expires = (options.nowSeconds ?? Math.floor(Date.now() / 1000)) + GATE_LIFETIME_SECONDS;
  const payload = `v1.${gateKey.keyId}.${action}.${expires}.${options.nonce ?? randomUUID()}`;
  return `${payload}.${createHmac("sha256", gateKey.key).update(payload).digest("hex")}`;
}
