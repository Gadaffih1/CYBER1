import type { Request, Response, NextFunction } from 'express';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import { cryptoService } from './cryptoService.ts';
import {
  SADC_SUPER_ADMIN_EMAIL,
  type TalkSasaRole,
  verifyTalkSasaToken,
} from './talksasaAuth.ts';

const adminApp = getApps().length
  ? getApp()
  : initializeApp({
      projectId: firebaseConfig.projectId,
    });

const adminAuth = getAuth(adminApp);

export interface AuthenticatedOperator {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  role: TalkSasaRole;
  tenantId: string;
  branchId?: string;
  authProvider: 'TALKSASA_SERVER' | 'FIREBASE';
}

export interface OperatorRequest extends Request {
  operator?: AuthenticatedOperator;
}

/**
 * Verifies operator Bearer tokens.
 * Primary path: TalkSasa self-hosted server HMAC-SHA256 Bearer tokens (`ts1.*`).
 * Fallback path: Firebase ID tokens (if an operator signed in via Google).
 */
export async function requireOperatorAuth(
  req: OperatorRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required: missing Bearer token.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required: empty Bearer token.' });
    return;
  }

  // 1. TalkSasa Server-Managed Token (Primary)
  if (token.startsWith('ts1.')) {
    const session = verifyTalkSasaToken(token);
    if (!session) {
      res.status(401).json({ error: 'Invalid or expired TalkSasa session token.' });
      return;
    }
    req.operator = {
      uid: session.uid,
      email: session.email,
      emailVerified: true,
      name: session.displayName,
      role: session.role,
      tenantId: session.tenantId,
      branchId: session.branchId,
      authProvider: 'TALKSASA_SERVER',
    };
    next();
    return;
  }

  // 2. Optional Firebase ID Token fallback
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    const isSeededSuperAdmin =
      email === SADC_SUPER_ADMIN_EMAIL || email === 'gadmoz@gmail.com';
    if (!decoded.email_verified && !isSeededSuperAdmin) {
      res.status(403).json({ error: 'Email verification is required for administrative actions.' });
      return;
    }

    req.operator = {
      uid: decoded.uid,
      email,
      emailVerified: true,
      name: decoded.name || (email === SADC_SUPER_ADMIN_EMAIL ? 'Gadsa SADC Super Admin' : undefined),
      role: isSeededSuperAdmin ? 'SUPER_ADMIN' : 'ATTENDANT',
      tenantId: isSeededSuperAdmin ? 'gadsa-platform' : 'pending',
      authProvider: 'FIREBASE',
    };
    next();
  } catch (err) {
    console.error('Operator token verification failed:', err);
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

export async function verifyWsOperatorToken(token: string): Promise<AuthenticatedOperator | null> {
  if (!token) return null;

  if (token.startsWith('ts1.')) {
    const session = verifyTalkSasaToken(token);
    if (!session) return null;
    return {
      uid: session.uid,
      email: session.email,
      emailVerified: true,
      name: session.displayName,
      role: session.role,
      tenantId: session.tenantId,
      branchId: session.branchId,
      authProvider: 'TALKSASA_SERVER',
    };
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    const isSeededSuperAdmin =
      email === SADC_SUPER_ADMIN_EMAIL || email === 'gadmoz@gmail.com';
    if (!decoded.email_verified && !isSeededSuperAdmin) return null;
    return {
      uid: decoded.uid,
      email,
      emailVerified: true,
      name: decoded.name || (email === SADC_SUPER_ADMIN_EMAIL ? 'Gadsa SADC Super Admin' : undefined),
      role: isSeededSuperAdmin ? 'SUPER_ADMIN' : 'ATTENDANT',
      tenantId: isSeededSuperAdmin ? 'gadsa-platform' : 'pending',
      authProvider: 'FIREBASE',
    };
  } catch {
    return null;
  }
}

/**
 * Verifies HMAC-SHA256 authenticated Windows Workstation Agent REST calls.
 */
export function verifyDeviceRequest(req: Request, res: Response, next: NextFunction): void {
  const deviceUid = String(req.headers['x-gadsa-device-uid'] ?? '');
  const tenantId = String(req.headers['x-gadsa-tenant-id'] ?? '');
  const timestamp = String(req.headers['x-gadsa-timestamp'] ?? '');
  const nonce = String(req.headers['x-gadsa-nonce'] ?? '');
  const signature = String(req.headers['x-gadsa-signature'] ?? '');

  if (!deviceUid || !tenantId || !timestamp || !nonce || !signature) {
    res.status(401).json({ error: 'Missing required device authentication headers.' });
    return;
  }

  const nonceCheck = cryptoService.consumeNonce(`http:${tenantId}:${deviceUid}:${nonce}`, timestamp);
  if (!nonceCheck.accepted) {
    res.status(403).json({ error: nonceCheck.reason });
    return;
  }

  const check = cryptoService.verifyCommandSignature({
    commandId: 'HTTP_REQ',
    tenantId,
    workstationId: deviceUid,
    deviceUid,
    commandType: req.method,
    payload: (req.body as Record<string, unknown>) ?? {},
    issuedAt: timestamp,
    expiresAt: new Date(Date.parse(timestamp) + 5 * 60 * 1000).toISOString(),
    nonce,
    signature,
  });

  if (!check.valid) {
    res.status(403).json({ error: check.reason ?? 'Device signature verification failed.' });
    return;
  }

  next();
}
