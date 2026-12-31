import "server-only";

import { mintGateToken, type GateAction, type GateKey, type GateSubject, type PayloadField } from "./gateToken";

// A SubmissionPermit is what guardAction() hands back for a public submission
// once rate limiting and CAPTCHA have passed. It can mint exactly ONE gate
// token, for its own action, bound to the identity and values given at that
// moment (features/submissions/gatedWrites.ts does this right before the RPC).
// Holding a permit is the only way application code can obtain a gate token.

const issued = new WeakSet<object>();

export type SubmissionPermit = {
  readonly action: GateAction;
  /** Mints the gate token. Throws if called twice. */
  mint(binding: { subject: GateSubject; payload: readonly PayloadField[] }): string;
};

export function createSubmissionPermit(gateKey: GateKey, action: GateAction): SubmissionPermit {
  let used = false;
  const permit: SubmissionPermit = {
    action,
    mint(binding) {
      if (used) throw new Error("Submission permit already used");
      used = true;
      return mintGateToken(gateKey, action, binding);
    },
  };
  issued.add(permit);
  return Object.freeze(permit);
}

/** True only for permits created by createSubmissionPermit (not look-alike objects). */
export function isSubmissionPermit(value: unknown): value is SubmissionPermit {
  return typeof value === "object" && value !== null && issued.has(value);
}
