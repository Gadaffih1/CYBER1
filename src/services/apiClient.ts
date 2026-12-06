import type { AdminCommandType, UserProfile } from '../types/domain';
import { getActiveOperatorToken } from './sessionToken';

export interface TalkSasaAuthStatus {
  hostingProvider: string;
  talksasaHost: string;
  talksasaRegion: string;
  storageEngine: string;
  superAdminEmail: string;
  configuredViaEnv: boolean;
  claimed: boolean;
  requiresFirstRunClaim: boolean;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getActiveOperatorToken();
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = await authHeaders();
  const res = await fetch(url, {
    ...init,
    headers: {
      ...headers,
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}

async function publicFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed with HTTP ${res.status}`);
  }
  return data as T;
}

export const talksasaAuthApi = {
  getStatus() {
    return publicFetch<TalkSasaAuthStatus>('/api/v1/auth/status');
  },

  claimSadcSuperAdmin(email: string, password: string) {
    return publicFetch<{ token: string; user: UserProfile; hosting: TalkSasaAuthStatus }>(
      '/api/v1/auth/sadc/claim',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }
    );
  },

  login(email: string, password: string) {
    return publicFetch<{ token: string; user: UserProfile; hosting: TalkSasaAuthStatus }>(
      '/api/v1/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      }
    );
  },

  logout() {
    return apiFetch<{ signedOut: boolean }>('/api/v1/auth/logout', { method: 'POST' });
  },

  me() {
    return apiFetch<{ user: UserProfile; hosting: TalkSasaAuthStatus }>('/api/v1/auth/me');
  },
};

export const backendApi = {
  getMonitoringSummary(tenantId?: string) {
    const qs = tenantId ? `?tenantId=${encodeURIComponent(tenantId)}` : '';
    return apiFetch<{
      connectedWsAgents: number;
      trackedAgents: number;
      activeConsoleSubscribers: number;
      replayAttacksBlocked: number;
      commandBreakdown: Record<string, number>;
      agents: Array<{
        tenantId: string;
        workstationId: string;
        deviceUid: string;
        agentVersion: string;
        osVersion: string;
        lockState: string;
        remainingSeconds: number;
        lastHeartbeatAt: string;
        wsConnected: boolean;
      }>;
      recentCommands: Array<{
        commandId: string;
        tenantId: string;
        workstationId: string;
        workstationName?: string;
        deviceUid: string;
        commandType: AdminCommandType;
        status: string;
        requestedByName: string;
        createdAt: string;
        expiresAt: string;
        acknowledgedAt?: string;
        errorDetails?: string;
        nonce: string;
        signature: string;
      }>;
    }>(`/api/v1/monitoring/summary${qs}`);
  },

  calculateCharge(payload: {
    billingType: 'FIXED_PACKAGE' | 'PER_MINUTE' | 'PER_HOUR' | 'PROMOTIONAL' | 'COMPLIMENTARY';
    durationMinutes: number;
    basePackagePrice: number;
    hourlyRateOverride?: number;
  }) {
    return apiFetch<{
      subtotal: number;
      discount: number;
      totalCharge: number;
      effectiveRatePerHour: number;
      notes: string;
    }>('/api/v1/billing/calculate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  authorizePaidSession(payload: {
    tenantId: string;
    branchId: string;
    workstationId: string;
    workstationName?: string;
    deviceUid: string;
    customerName?: string;
    billingType: 'FIXED_PACKAGE' | 'PER_MINUTE' | 'PER_HOUR' | 'PROMOTIONAL' | 'COMPLIMENTARY';
    durationMinutes: number;
    basePackagePrice: number;
    hourlyRateOverride?: number;
    currency: string;
    paymentMethod: 'CASH' | 'MPESA' | 'PAYBILL' | 'TILL' | 'PREPAID' | 'COMPLIMENTARY' | 'OTHER';
    paymentReference?: string;
    idempotencyKey: string;
    workstationSuspended?: boolean;
  }) {
    return apiFetch<{
      authorized: boolean;
      deduplicated: boolean;
      pricing: { totalCharge: number; notes: string };
      payment: { transactionRef: string; status: string; message: string };
      command: {
        commandId: string;
        status: string;
        nonce: string;
        signature: string;
        expiresAt: string;
      };
    }>('/api/v1/sessions/authorize', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  dispatchCommand(payload: {
    tenantId: string;
    workstationId: string;
    workstationName?: string;
    deviceUid: string;
    commandType: AdminCommandType;
    payload?: Record<string, unknown>;
    idempotencyKey?: string;
    workstationSuspended?: boolean;
    hasAuthorizedPaidSession?: boolean;
  }) {
    return apiFetch<{
      command: {
        commandId: string;
        status: string;
        nonce: string;
        signature: string;
        expiresAt: string;
      };
      deduplicated: boolean;
    }>('/api/v1/commands', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  dispatchBulkCommand(payload: {
    tenantId: string;
    commandType: AdminCommandType;
    targets: Array<{
      workstationId: string;
      workstationName?: string;
      deviceUid: string;
      suspended?: boolean;
    }>;
  }) {
    return apiFetch<{
      results: Array<{
        commandId: string;
        workstationId: string;
        deviceUid: string;
        status: string;
        nonce: string;
        signature: string;
        expiresAt: string;
      }>;
      rejectedCount: number;
    }>('/api/v1/commands/bulk', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  provisionWindowsAgent(payload: {
    tenantId: string;
    branchId: string;
    workstationId: string;
    deviceUid: string;
    computerNumber: number;
    businessName: string;
  }) {
    return apiFetch<{ enrollmentConfig: Record<string, unknown> }>('/api/v1/devices/provision', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deployPolicy(payload: {
    tenantId: string;
    policyId: string;
    scope: 'GLOBAL' | 'BRANCH' | 'WORKSTATION';
    policyType: string;
    target: string;
    action: string;
    targets: Array<{ workstationId: string; deviceUid: string }>;
  }) {
    return apiFetch<{ deployed: boolean; commandIds: string[] }>('/api/v1/policies/deploy', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  enrollAgentWithCode(payload: {
    installCode: string;
    computerName: string;
    computerNumber?: number;
    machineFingerprint?: string;
    osVersion?: string;
    agentVersion?: string;
  }) {
    return publicFetch<{
      enrolled: boolean;
      tenantId: string;
      branchId: string;
      workstation: {
        id: string;
        tenantId: string;
        branchId: string;
        computerNumber: number;
        name: string;
        deviceUid: string;
      };
      quotaRemaining: number;
      enrollmentConfig: Record<string, unknown>;
    }>('/api/v1/agent/enroll', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
