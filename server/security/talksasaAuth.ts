import crypto from 'node:crypto';

export const SADC_SUPER_ADMIN_EMAIL = (
  process.env.GADSA_SUPER_ADMIN_EMAIL || 'sadc@gadsasystems.co.ke'
)
  .trim()
  .toLowerCase();

export type TalkSasaRole = 'SUPER_ADMIN' | 'BUSINESS_OWNER' | 'BRANCH_MANAGER' | 'ATTENDANT';

export interface TalkSasaSessionPayload {
  jti: string;
  uid: string;
  email: string;
  displayName: string;
  role: TalkSasaRole;
  tenantId: string;
  branchId?: string;
  host: string;
  iat: number;
  exp: number;
}

const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const SESSION_SECRET: Buffer = (() => {
  const configured = process.env.GADSA_SESSION_SECRET?.trim();
  if (configured && configured.length >= 32) {
    return crypto.createHash('sha256').update(configured).digest();
  }
  return crypto.randomBytes(32);
})();

const revokedJtis = new Map<string, number>();

function pruneRevocations(): void {
  const now = Math.floor(Date.now() / 1000);
  for (const [jti, exp] of revokedJtis.entries()) {
    if (exp <= now) {
      revokedJtis.delete(jti);
    }
  }
}

/**
 * Hashes a user password with Node's built-in scrypt (N=16384, r=8, p=1) and a 16-byte random salt.
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verifies a plaintext password against a stored scrypt$salt$hash using constant-time comparison.
 */
export function verifyPasswordHash(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Constant-time verification against a server-side environment secret (process.env.GADSA_SUPER_ADMIN_PASSWORD).
 */
export function verifyEnvSecret(candidate: string, expectedSecret: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(expectedSecret).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Issues a signed TalkSasa Server Bearer session token (held only in browser JS memory, never localStorage).
 */
export function issueTalkSasaToken(input: {
  uid: string;
  email: string;
  displayName: string;
  role: TalkSasaRole;
  tenantId: string;
  branchId?: string;
}): { token: string; session: TalkSasaSessionPayload } {
  const now = Math.floor(Date.now() / 1000);
  const session: TalkSasaSessionPayload = {
    jti: crypto.randomUUID(),
    uid: input.uid,
    email: input.email.toLowerCase(),
    displayName: input.displayName,
    role: input.role,
    tenantId: input.tenantId,
    branchId: input.branchId,
    host: process.env.TALKSASA_HOST || 'talksasa-primary.gadsasystems.co.ke',
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  };

  const payloadB64 = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`ts1.${payloadB64}`)
    .digest('base64url');

  return {
    token: `ts1.${payloadB64}.${sigB64}`,
    session,
  };
}

/**
 * Verifies a TalkSasa Server Bearer token (signature, expiry, and revocation check).
 */
export function verifyTalkSasaToken(token: string): TalkSasaSessionPayload | null {
  if (!token || !token.startsWith('ts1.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefix, payloadB64, sigB64] = parts;
  if (prefix !== 'ts1' || !payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(`ts1.${payloadB64}`)
    .digest();

  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return null;
  }

  if (expectedSig.length !== providedSig.length) return null;
  if (!crypto.timingSafeEqual(expectedSig, providedSig)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf8')
    ) as TalkSasaSessionPayload;
    const now = Math.floor(Date.now() / 1000);
    if (!parsed.exp || parsed.exp <= now) return null;
    if (revokedJtis.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function revokeTalkSasaToken(token: string): void {
  const verified = verifyTalkSasaToken(token);
  if (!verified) return;
  pruneRevocations();
  revokedJtis.set(verified.jti, verified.exp);
}
