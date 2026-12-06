import type {
  AttendantPermissions,
  AuditLog,
  Branch,
  Customer,
  ExpenseRecord,
  PaymentRecord,
  PlatformNotification,
  PlatformSettings,
  PolicyRule,
  PricingPackage,
  SessionRecord,
  SubscriptionPlan,
  SupportTicket,
  Tenant,
  UserProfile,
  Workstation,
  WorkstationCommand,
  WorkstationInstallCode,
} from '../types/domain';
import { apiFetch, talksasaAuthApi } from './apiClient';

/**
 * All GADSA Cyber Timer data, settings, access controls, and authentication
 * are persisted and served from the TalkSasa host backend (/api/v1/talksasa/*).
 */

export async function ensureCurrentUserProfile(): Promise<UserProfile | null> {
  try {
    const { user } = await talksasaAuthApi.me();
    return user;
  } catch {
    return null;
  }
}

export async function recordAuditLog(entry: {
  tenantId: string;
  actorRole: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  details: string;
}): Promise<void> {
  await apiFetch('/api/v1/talksasa/audit-logs', {
    method: 'POST',
    body: JSON.stringify(entry),
  });
}

// =============================================================================
// PLATFORM (SUPER ADMIN) REPOSITORY — TALKSASA HOSTED
// =============================================================================

export async function fetchPlatformOverview() {
  return apiFetch<{
    hosting?: {
      provider: string;
      host: string;
      region: string;
      storageEngine: string;
    };
    tenants: Tenant[];
    plans: SubscriptionPlan[];
    subscriptionPayments: PaymentRecord[];
    tickets: SupportTicket[];
    notifications: PlatformNotification[];
    auditLogs: AuditLog[];
    settings: PlatformSettings;
    allBranches: Branch[];
    allWorkstations: Workstation[];
    allActiveSessions: SessionRecord[];
  }>('/api/v1/talksasa/platform/overview');
}

export async function createSubscriptionPlan(plan: Omit<SubscriptionPlan, 'id'>): Promise<string> {
  const { id } = await apiFetch<{ id: string }>('/api/v1/talksasa/platform/plans', {
    method: 'POST',
    body: JSON.stringify(plan),
  });
  return id;
}

export async function registerBusinessTenant(input: {
  businessName: string;
  ownerName: string;
  ownerEmail: string;
  ownerPassword?: string;
  phone: string;
  city: string;
  country: string;
  currency: string;
  planId: string;
  planName: string;
  workstationLimit: number;
  branchLimit: number;
  userLimit: number;
  monthlyFee: number;
  gracePeriodDays: number;
  status: Tenant['status'];
}): Promise<string> {
  const { id } = await apiFetch<{ id: string }>('/api/v1/talksasa/platform/tenants', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return id;
}

export async function updateTenantRecord(
  tenantId: string,
  updates: Partial<Tenant>,
  auditAction: string,
  auditDetails: string
): Promise<void> {
  await apiFetch(`/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ updates, auditAction, auditDetails }),
  });
}

export async function recordSubscriptionPayment(input: {
  tenantId: string;
  tenantName: string;
  amount: number;
  currency: string;
  method: PaymentRecord['method'];
  reference: string;
}): Promise<string> {
  const { id } = await apiFetch<{ id: string }>('/api/v1/talksasa/platform/subscription-payments', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return id;
}

export async function updateSupportTicketDiagnostics(
  ticketId: string,
  tenantId: string,
  updates: Partial<SupportTicket>
): Promise<void> {
  await apiFetch(
    `/api/v1/talksasa/platform/support-tickets/${encodeURIComponent(ticketId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ tenantId, updates }),
    }
  );
}

export async function createSupportTicket(input: Omit<SupportTicket, 'id'>): Promise<string> {
  const { id } = await apiFetch<{ id: string }>('/api/v1/talksasa/platform/support-tickets', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return id;
}

export async function markNotificationRead(id: string): Promise<void> {
  await apiFetch(`/api/v1/talksasa/notifications/${encodeURIComponent(id)}/read`, {
    method: 'PATCH',
  });
}

export async function savePlatformSettings(settings: Omit<PlatformSettings, 'id'>): Promise<void> {
  await apiFetch('/api/v1/talksasa/platform/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

// =============================================================================
// TENANT-SCOPED (BUSINESS OWNER & ATTENDANT) REPOSITORY — TALKSASA HOSTED
// =============================================================================

export async function fetchTenantWorkspace(tenantId: string, includeCustomers = true) {
  return apiFetch<{
    tenant: Tenant | null;
    branches: Branch[];
    workstations: Workstation[];
    packages: PricingPackage[];
    customers: Customer[];
    sessions: SessionRecord[];
    payments: PaymentRecord[];
    commands: WorkstationCommand[];
    expenses: ExpenseRecord[];
    policies: PolicyRule[];
    staff: UserProfile[];
    installCodes: WorkstationInstallCode[];
    auditLogs: AuditLog[];
    notifications: PlatformNotification[];
  }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/workspace?includeCustomers=${includeCustomers ? 'true' : 'false'}`
  );
}

export async function generateWorkstationInstallCode(
  tenantId: string,
  payload: {
    branchId: string;
    label: string;
    expiresInHours: number;
    maxUses: number;
  }
) {
  return apiFetch<{
    code: WorkstationInstallCode;
    quota: { limit: number; activeCount: number; remaining: number };
  }>(`/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/install-codes`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function revokeWorkstationInstallCode(tenantId: string, codeId: string) {
  return apiFetch<{ revoked: boolean }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/install-codes/${encodeURIComponent(codeId)}/revoke`,
    { method: 'POST' }
  );
}

export async function fetchWindowsInstallerScript(
  tenantId: string,
  options?: { code?: string; branchName?: string }
) {
  const qs = new URLSearchParams();
  if (options?.code) qs.set('code', options.code);
  if (options?.branchName) qs.set('branchName', options.branchName);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  return apiFetch<{ filename: string; serverUrl: string; content: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/installer-script${query}`
  );
}

export async function createTenantBranch(tenantId: string, branch: Omit<Branch, 'id' | 'tenantId'>) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/branches`,
    {
      method: 'POST',
      body: JSON.stringify(branch),
    }
  );
  return id;
}

export async function createTenantWorkstation(
  tenantId: string,
  ws: Omit<Workstation, 'id' | 'tenantId'>
) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/workstations`,
    {
      method: 'POST',
      body: JSON.stringify(ws),
    }
  );
  return id;
}

export async function updateTenantWorkstation(
  tenantId: string,
  workstationId: string,
  updates: {
    name?: string;
    computerNumber?: number;
    branchId?: string;
    active?: boolean;
    hourlyRateOverride?: number | null;
  }
) {
  return apiFetch<{ workstation: Workstation }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/workstations/${encodeURIComponent(workstationId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }
  );
}

export async function createPricingPackage(
  tenantId: string,
  pkg: Omit<PricingPackage, 'id' | 'tenantId'>
) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/packages`,
    {
      method: 'POST',
      body: JSON.stringify(pkg),
    }
  );
  return id;
}

export async function createCustomerRecord(
  tenantId: string,
  cust: Omit<Customer, 'id' | 'tenantId'>
) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/customers`,
    {
      method: 'POST',
      body: JSON.stringify(cust),
    }
  );
  return id;
}

export async function topUpCustomerBalance(
  tenantId: string,
  customer: Customer,
  amount: number,
  currency: string,
  method: PaymentRecord['method'],
  reference: string
) {
  await apiFetch(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/customers/${encodeURIComponent(customer.id)}/topup`,
    {
      method: 'POST',
      body: JSON.stringify({ amount, currency, method, reference }),
    }
  );
}

export async function createStaffMember(
  tenantId: string,
  staff: {
    displayName: string;
    email: string;
    role: 'BRANCH_MANAGER' | 'ATTENDANT';
    branchId: string;
    password?: string;
    permissions?: Partial<AttendantPermissions>;
  }
) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/staff`,
    {
      method: 'POST',
      body: JSON.stringify(staff),
    }
  );
  return id;
}

export async function updateStaffMember(
  tenantId: string,
  staffId: string,
  updates: {
    role?: 'BRANCH_MANAGER' | 'ATTENDANT';
    branchId?: string;
    status?: 'ACTIVE' | 'SUSPENDED';
    permissions?: Partial<AttendantPermissions>;
    password?: string;
  }
) {
  return apiFetch<{ staff: UserProfile }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/staff/${encodeURIComponent(staffId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(updates),
    }
  );
}

export async function createExpenseRecord(
  tenantId: string,
  expense: Omit<ExpenseRecord, 'id' | 'tenantId'>
) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/expenses`,
    {
      method: 'POST',
      body: JSON.stringify(expense),
    }
  );
  return id;
}

export async function createPolicyRule(
  tenantId: string,
  rule: Omit<PolicyRule, 'id' | 'tenantId'>
) {
  const { id } = await apiFetch<{ id: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/policies`,
    {
      method: 'POST',
      body: JSON.stringify(rule),
    }
  );
  return id;
}

export async function rollbackPolicyRule(tenantId: string, policy: PolicyRule) {
  await apiFetch(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/policies/${encodeURIComponent(policy.id)}/rollback`,
    {
      method: 'POST',
    }
  );
}

export async function deletePolicyRule(tenantId: string, policyId: string) {
  await apiFetch(
    `/api/v1/talksasa/tenants/${encodeURIComponent(tenantId)}/policies/${encodeURIComponent(policyId)}`,
    {
      method: 'DELETE',
    }
  );
}

export async function persistAuthorizedSessionBundle(params: {
  tenantId: string;
  workstation: Workstation;
  customer?: Customer | null;
  packageName: string;
  billingType: string;
  allocatedMinutes: number;
  graceMinutes: number;
  amountCharged: number;
  currency: string;
  paymentMethod: SessionRecord['paymentMethod'];
  paymentReference: string;
  idempotencyKey: string;
  command: {
    commandId: string;
    status: WorkstationCommand['status'];
    nonce: string;
    signature: string;
    expiresAt: string;
  };
}): Promise<{ sessionId: string; paymentId: string }> {
  return apiFetch<{ sessionId: string; paymentId: string }>(
    `/api/v1/talksasa/tenants/${encodeURIComponent(params.tenantId)}/sessions/bundle`,
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
}

export async function persistCommandAndWorkstationMutation(params: {
  tenantId: string;
  workstation: Workstation;
  command: {
    commandId: string;
    commandType: WorkstationCommand['commandType'];
    status: WorkstationCommand['status'];
    nonce: string;
    signature: string;
    expiresAt: string;
    payloadSummary: string;
  };
  workstationUpdates?: Partial<Workstation>;
  sessionUpdates?: { sessionId: string; updates: Partial<SessionRecord> };
  extraPayment?: {
    amount: number;
    currency: string;
    method: PaymentRecord['method'];
    reference: string;
  };
}) {
  await apiFetch(
    `/api/v1/talksasa/tenants/${encodeURIComponent(params.tenantId)}/commands/persist`,
    {
      method: 'POST',
      body: JSON.stringify(params),
    }
  );
}

export async function initializeCommercialWorkspace(): Promise<void> {
  await apiFetch('/api/v1/talksasa/platform/initialize', {
    method: 'POST',
  });
}
