import "server-only";

import { createHash, createHmac, randomUUID } from "node:crypto";

// Database submission gate token, version 2 (see
// supabase/migrations/20261229000000_submission_gate.sql and
// docs/PUBLIC_SUBMISSION_SECURITY.md). Minted by the server only after CAPTCHA
// and rate limiting have passed, sent to the database in the same request
// through a submit_* RPC, and never to the browser.
//
//   v2.<key_id>.<action>.<expires_unix>.<nonce_uuid>.<mac_hex>
//   mac = HMAC-SHA-256(key, "v2|key_id|action|expires|nonce|subject|payload_sha256")
//
// subject is the caller's user id (lower-case UUID) or "anon"; payload_sha256
// is payloadDigest() of the exact values the RPC inserts, in RPC order. The
// database recomputes both from auth.uid() and the RPC arguments, so a token
// works only for that action, that identity and those values. The token
// itself carries no personal data. SUBMISSION_GATE_KEY is the hex key also
// stored in private.submission_gate_keys.

export type GateAction = "contact" | "booking" | "resource_enquiry";
export type GateKey = { keyId: string; key: Buffer };
export type GateSubject = string; // lower-case UUID or "anon"
export type PayloadField = string | null;

export const GATE_LIFETIME_SECONDS = 60;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function readGateKey(env: Record<string, string | undefined>): GateKey | null | "invalid" {
  const keyId = env.SUBMISSION_GATE_KEY_ID?.trim();
  const hex = env.SUBMISSION_GATE_KEY?.trim();
  if (!keyId && !hex) return null;
  if (!keyId || !hex || !/^[a-z0-9]{1,16}$/.test(keyId) || !/^(?:[0-9a-fA-F]{2}){32,}$/.test(hex)) return "invalid";
  return { keyId, key: Buffer.from(hex, "hex") };
}

/**
 * SHA-256 (hex) of the values, each length-prefixed so field boundaries cannot
 * shift: NULL -> "~", otherwise "<utf8 byte length>:<value>", joined with "|".
 * Identical to private.submission_payload_digest() in the database.
 */
export function payloadDigest(fields: readonly PayloadField[]): string {
  const canonical = fields
    .map((field) => (field === null ? "~" : `${Buffer.byteLength(field, "utf8")}:${field}`))
    .join("|");
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export function gateSubject(userId: string | null | undefined): GateSubject {
  if (userId == null) return "anon";
  const id = userId.toLowerCase();
  if (!UUID_PATTERN.test(id)) throw new Error("Invalid user id for a submission gate");
  return id;
}

export function mintGateToken(
  gateKey: GateKey,
  action: GateAction,
  binding: { subject: GateSubject; payload: readonly PayloadField[] },
  options: { nowSeconds?: number; nonce?: string } = {},
): string {
  const expires = String((options.nowSeconds ?? Math.floor(Date.now() / 1000)) + GATE_LIFETIME_SECONDS);
  const nonce = options.nonce ?? randomUUID();
  const mac = createHmac("sha256", gateKey.key)
    .update(["v2", gateKey.keyId, action, expires, nonce, binding.subject, payloadDigest(binding.payload)].join("|"), "utf8")
    .digest("hex");
  return ["v2", gateKey.keyId, action, expires, nonce, mac].join(".");
}
