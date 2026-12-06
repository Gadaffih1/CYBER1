import crypto from 'node:crypto';

const MASTER_SIGNING_KEY =
  process.env.GADSA_COMMAND_SIGNING_SECRET && process.env.GADSA_COMMAND_SIGNING_SECRET.length >= 16
    ? process.env.GADSA_COMMAND_SIGNING_SECRET
    : crypto.randomBytes(32).toString('hex');

const DEFAULT_REPLAY_WINDOW_MS = 5 * 60 * 1000; // 5 minutes

export interface SignedCommandEnvelope {
  commandId: string;
  tenantId: string;
  workstationId: string;
  deviceUid: string;
  commandType: string;
  payload: Record<string, unknown>;
  issuedAt: string;
  expiresAt: string;
  nonce: string;
  signature: string;
}

class CryptoService {
  private readonly deviceSecrets = new Map<string, string>();
  private readonly seenNonces = new Map<string, number>();
  private replayBlocksCount = 0;

  /**
   * Derives a deterministic per-device HMAC secret when not explicitly provisioned,
   * or stores an explicitly enrolled device secret in memory for real-time agent signing.
   */
  public getOrProvisionDeviceSecret(tenantId: string, deviceUid: string): string {
    const key = `${tenantId}:${deviceUid}`;
    const existing = this.deviceSecrets.get(key);
    if (existing) return existing;

    const derived = crypto
      .createHmac('sha256', MASTER_SIGNING_KEY)
      .update(`gadsa-device-secret:${tenantId}:${deviceUid}`)
      .digest('hex');
    this.deviceSecrets.set(key, derived);
    return derived;
  }

  public rotateDeviceSecret(tenantId: string, deviceUid: string): string {
    const fresh = crypto.randomBytes(32).toString('hex');
    this.deviceSecrets.set(`${tenantId}:${deviceUid}`, fresh);
    return fresh;
  }

  public buildCanonicalPayload(fields: {
    commandId: string;
    tenantId: string;
    deviceUid: string;
    commandType: string;
    issuedAt: string;
    expiresAt: string;
    nonce: string;
    payload: Record<string, unknown>;
  }): string {
    return [
      fields.commandId,
      fields.tenantId,
      fields.deviceUid,
      fields.commandType,
      fields.issuedAt,
      fields.expiresAt,
      fields.nonce,
      JSON.stringify(fields.payload ?? {}),
    ].join('|');
  }

  public signCommand(
    fields: Omit<SignedCommandEnvelope, 'signature'>
  ): SignedCommandEnvelope {
    const secret = this.getOrProvisionDeviceSecret(fields.tenantId, fields.deviceUid);
    const canonical = this.buildCanonicalPayload(fields);
    const signature = crypto.createHmac('sha256', secret).update(canonical).digest('hex');
    return { ...fields, signature };
  }

  public verifyCommandSignature(envelope: SignedCommandEnvelope): {
    valid: boolean;
    reason?: string;
  } {
    const now = Date.now();
    const expiresMs = Date.parse(envelope.expiresAt);
    if (Number.isNaN(expiresMs) || expiresMs < now) {
      return { valid: false, reason: 'Command has expired' };
    }

    const secret = this.getOrProvisionDeviceSecret(envelope.tenantId, envelope.deviceUid);
    const canonical = this.buildCanonicalPayload(envelope);
    const expected = crypto.createHmac('sha256', secret).update(canonical).digest('hex');

    const sigBuf = Buffer.from(envelope.signature, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false, reason: 'Invalid HMAC-SHA256 command signature' };
    }

    return { valid: true };
  }

  /**
   * Anti-replay nonce check with bounded TTL cleanup.
   */
  public consumeNonce(nonce: string, timestampIso?: string): { accepted: boolean; reason?: string } {
    const now = Date.now();
    this.pruneExpiredNonces(now);

    if (timestampIso) {
      const ts = Date.parse(timestampIso);
      if (Number.isNaN(ts) || Math.abs(now - ts) > DEFAULT_REPLAY_WINDOW_MS) {
        this.replayBlocksCount += 1;
        return { accepted: false, reason: 'Timestamp outside allowed replay window' };
      }
    }

    if (this.seenNonces.has(nonce)) {
      this.replayBlocksCount += 1;
      return { accepted: false, reason: 'Replay detected: nonce already consumed' };
    }

    this.seenNonces.set(nonce, now + DEFAULT_REPLAY_WINDOW_MS);
    return { accepted: true };
  }

  public getReplayBlocksCount(): number {
    return this.replayBlocksCount;
  }

  public hashPassword(password: string): string {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = crypto.scryptSync(password, salt, 64).toString('hex');
    return `scrypt$${salt}$${derived}`;
  }

  public verifyPassword(password: string, storedHash: string): boolean {
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const [, salt, originalHex] = parts;
    const candidateHex = crypto.scryptSync(password, salt, 64).toString('hex');
    const a = Buffer.from(candidateHex, 'hex');
    const b = Buffer.from(originalHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  private pruneExpiredNonces(now: number): void {
    for (const [key, expiresAt] of this.seenNonces.entries()) {
      if (expiresAt <= now) {
        this.seenNonces.delete(key);
      }
    }
  }
}

export const cryptoService = new CryptoService();
