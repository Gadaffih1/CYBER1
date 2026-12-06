import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type {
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
} from '../types/domain';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`;
}

export async function ensureCurrentUserProfile(): Promise<UserProfile | null> {
  const user = auth.currentUser;
  if (!user) return null;

  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      return { id: snap.id, ...(snap.data() as Omit<UserProfile, 'id'>) };
    }

    const isBootstrapAdmin = user.email === 'gadmoz@gmail.com';
    const profile: Omit<UserProfile, 'id'> = {
      uid: user.uid,
      email: user.email || 'operator@gadsasystems.com',
      displayName: user.displayName || user.email?.split('@')[0] || 'Platform Operator',
      role: isBootstrapAdmin ? 'SUPER_ADMIN' : 'ATTENDANT',
      tenantId: isBootstrapAdmin ? 'gadsa-platform' : 'pending',
      status: isBootstrapAdmin ? 'ACTIVE' : 'PENDING',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await setDoc(ref, profile);
    return { id: user.uid, ...profile };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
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
  const user = auth.currentUser;
  if (!user) return;
  const id = makeId('aud');
  try {
    await setDoc(doc(db, 'auditLogs', id), {
      tenantId: entry.tenantId,
      actorUid: user.uid,
      actorEmail: user.email || '',
      actorRole: entry.actorRole,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId || id,
      severity: entry.severity,
      details: entry.details.slice(0, 490),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${id}`);
  }
}

// =============================================================================
// PLATFORM (SUPER ADMIN) REPOSITORY
// =============================================================================

export async function fetchPlatformOverview() {
  try {
    const [tenantsSnap, plansSnap, subPaySnap, ticketsSnap, notifSnap, auditSnap, settingsSnap] =
      await Promise.all([
        getDocs(query(collection(db, 'tenants'), limit(100))),
        getDocs(query(collection(db, 'subscriptionPlans'), limit(50))),
        getDocs(query(collection(db, 'subscriptionPayments'), orderBy('recordedAt', 'desc'), limit(100))),
        getDocs(query(collection(db, 'supportTickets'), limit(50))),
        getDocs(query(collection(db, 'notifications'), limit(60))),
        getDocs(query(collection(db, 'auditLogs'), orderBy('timestamp', 'desc'), limit(100))),
        getDoc(doc(db, 'platformSettings', 'global')),
      ]);

    const tenants = tenantsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Tenant, 'id'>) }));
    const plans = plansSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubscriptionPlan, 'id'>) }));
    const subscriptionPayments = subPaySnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PaymentRecord, 'id'>),
    }));
    const tickets = ticketsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SupportTicket, 'id'>),
    }));
    const notifications = notifSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PlatformNotification, 'id'>),
    }));
    const auditLogs = auditSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLog, 'id'>),
    }));
    const settings: PlatformSettings = settingsSnap.exists()
      ? { id: settingsSnap.id, ...(settingsSnap.data() as Omit<PlatformSettings, 'id'>) }
      : {
          id: 'global',
          platformName: 'GADSA Cyber Timer Cloud',
          supportEmail: 'support@gadsasystems.com',
          defaultGracePeriodDays: 7,
          commandExpirySeconds: 90,
          replayWindowSeconds: 300,
          minAgentVersion: '1.4.0-win',
          requireEmailVerification: true,
          enforceStrictPrivacyBoundary: true,
        };

    // Aggregate branch, workstation, and active session counts across active tenants
    const allBranches: Branch[] = [];
    const allWorkstations: Workstation[] = [];
    const allActiveSessions: SessionRecord[] = [];

    for (const t of tenants.slice(0, 15)) {
      const [bSnap, wSnap, sSnap] = await Promise.all([
        getDocs(query(collection(db, 'tenants', t.id, 'branches'), limit(30))),
        getDocs(query(collection(db, 'tenants', t.id, 'workstations'), limit(60))),
        getDocs(
          query(
            collection(db, 'tenants', t.id, 'sessions'),
            where('status', 'in', ['ACTIVE', 'PAUSED', 'PENDING_UNLOCK']),
            limit(50)
          )
        ),
      ]);
      bSnap.forEach((d) => allBranches.push({ id: d.id, ...(d.data() as Omit<Branch, 'id'>) }));
      wSnap.forEach((d) => allWorkstations.push({ id: d.id, ...(d.data() as Omit<Workstation, 'id'>) }));
      sSnap.forEach((d) => allActiveSessions.push({ id: d.id, ...(d.data() as Omit<SessionRecord, 'id'>) }));
    }

    return {
      tenants,
      plans,
      subscriptionPayments,
      tickets,
      notifications,
      auditLogs,
      settings,
      allBranches,
      allWorkstations,
      allActiveSessions,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'platformOverview');
  }
}

export async function createSubscriptionPlan(plan: Omit<SubscriptionPlan, 'id'>): Promise<string> {
  const id = makeId('plan');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'subscriptionPlans', id), {
      ...plan,
      createdAt: now,
      updatedAt: now,
    });
    await recordAuditLog({
      tenantId: 'gadsa-platform',
      actorRole: 'SUPER_ADMIN',
      action: 'SUBSCRIPTION_PLAN_CREATED',
      resourceType: 'subscriptionPlans',
      resourceId: id,
      severity: 'INFO',
      details: `Created plan ${plan.name} (${plan.billingCycle}) at ${plan.currency} ${plan.price}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `subscriptionPlans/${id}`);
  }
}

export async function registerBusinessTenant(input: {
  businessName: string;
  ownerName: string;
  ownerEmail: string;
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
  const id = makeId('ten');
  const slug = input.businessName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) + '-' + id.slice(-4);
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'tenants', id), {
      businessName: input.businessName,
      slug,
      ownerUid: auth.currentUser?.uid || '',
      ownerName: input.ownerName,
      ownerEmail: input.ownerEmail,
      phone: input.phone,
      city: input.city,
      country: input.country,
      currency: input.currency,
      status: input.status,
      planId: input.planId,
      planName: input.planName,
      subscriptionStatus: input.status === 'ACTIVE' ? 'ACTIVE' : 'TRIAL',
      workstationLimit: input.workstationLimit,
      branchLimit: input.branchLimit,
      userLimit: input.userLimit,
      monthlyFee: input.monthlyFee,
      gracePeriodDays: input.gracePeriodDays,
      welcomeMessage: `Welcome to ${input.businessName}. Contact the attendant with your PC number to start a session.`,
      createdAt: now,
      updatedAt: now,
    });

    // Provision default main branch
    const branchId = makeId('br');
    await setDoc(doc(db, 'tenants', id, 'branches', branchId), {
      tenantId: id,
      name: `${input.city || 'Main'} Flagship Branch`,
      code: 'MAIN-01',
      address: `${input.city || 'Central Business District'}, ${input.country}`,
      managerName: input.ownerName,
      workstationCapacity: input.workstationLimit,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });

    await recordAuditLog({
      tenantId: id,
      actorRole: 'SUPER_ADMIN',
      action: 'TENANT_REGISTERED',
      resourceType: 'tenants',
      resourceId: id,
      severity: 'INFO',
      details: `Registered tenant "${input.businessName}" (${input.status}) with limit ${input.workstationLimit} PCs.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${id}`);
  }
}

export async function updateTenantRecord(
  tenantId: string,
  updates: Partial<Tenant>,
  auditAction: string,
  auditDetails: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tenants', tenantId), {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    await recordAuditLog({
      tenantId,
      actorRole: 'SUPER_ADMIN',
      action: auditAction,
      resourceType: 'tenants',
      resourceId: tenantId,
      severity: updates.status === 'SUSPENDED' || updates.status === 'REJECTED' ? 'WARNING' : 'INFO',
      details: auditDetails,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}`);
  }
}

export async function recordSubscriptionPayment(input: {
  tenantId: string;
  tenantName: string;
  amount: number;
  currency: string;
  method: PaymentRecord['method'];
  reference: string;
}): Promise<string> {
  const id = makeId('subpay');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'subscriptionPayments', id), {
      tenantId: input.tenantId,
      tenantName: input.tenantName,
      scope: 'SUBSCRIPTION',
      amount: input.amount,
      currency: input.currency,
      method: input.method,
      reference: input.reference,
      idempotencyKey: `sub-${input.tenantId}-${Date.now()}`,
      status: 'COMPLETED',
      recordedAt: now,
    });
    await updateDoc(doc(db, 'tenants', input.tenantId), {
      subscriptionStatus: 'ACTIVE',
      updatedAt: now,
    });
    await recordAuditLog({
      tenantId: input.tenantId,
      actorRole: 'SUPER_ADMIN',
      action: 'SUBSCRIPTION_PAYMENT_RECORDED',
      resourceType: 'subscriptionPayments',
      resourceId: id,
      severity: 'INFO',
      details: `Recorded ${input.currency} ${input.amount} subscription payment (${input.method} / ${input.reference}) for ${input.tenantName}.`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `subscriptionPayments/${id}`);
  }
}

export async function updateSupportTicketDiagnostics(
  ticketId: string,
  tenantId: string,
  updates: Partial<SupportTicket>
): Promise<void> {
  try {
    await updateDoc(doc(db, 'supportTickets', ticketId), {
      ...updates,
      updatedAt: new Date().toISOString(),
    });
    await recordAuditLog({
      tenantId,
      actorRole: 'SUPER_ADMIN',
      action: 'SUPPORT_DIAGNOSTIC_UPDATED',
      resourceType: 'supportTickets',
      resourceId: ticketId,
      severity: updates.diagnosticScope && updates.diagnosticScope !== 'NONE' ? 'WARNING' : 'INFO',
      details: `Ticket ${ticketId} updated: scope=${updates.diagnosticScope ?? 'unchanged'}, status=${updates.status ?? 'unchanged'}, justification=${updates.diagnosticJustification ?? 'N/A'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `supportTickets/${ticketId}`);
  }
}

export async function createSupportTicket(input: Omit<SupportTicket, 'id'>): Promise<string> {
  const id = makeId('tkt');
  try {
    await setDoc(doc(db, 'supportTickets', id), {
      ...input,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `supportTickets/${id}`);
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function savePlatformSettings(settings: Omit<PlatformSettings, 'id'>): Promise<void> {
  try {
    await setDoc(doc(db, 'platformSettings', 'global'), {
      ...settings,
      updatedAt: new Date().toISOString(),
    });
    await recordAuditLog({
      tenantId: 'gadsa-platform',
      actorRole: 'SUPER_ADMIN',
      action: 'PLATFORM_SETTINGS_UPDATED',
      resourceType: 'platformSettings',
      resourceId: 'global',
      severity: 'WARNING',
      details: `Updated global settings (grace=${settings.defaultGracePeriodDays}d, cmdTTL=${settings.commandExpirySeconds}s, minAgent=${settings.minAgentVersion}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformSettings/global');
  }
}

// =============================================================================
// TENANT-SCOPED (BUSINESS OWNER & ATTENDANT) REPOSITORY
// =============================================================================

export async function fetchTenantWorkspace(tenantId: string, includeCustomers = true) {
  try {
    const queries = [
      getDoc(doc(db, 'tenants', tenantId)),
      getDocs(query(collection(db, 'tenants', tenantId, 'branches'), limit(50))),
      getDocs(query(collection(db, 'tenants', tenantId, 'workstations'), limit(100))),
      getDocs(query(collection(db, 'tenants', tenantId, 'pricingPackages'), limit(50))),
      getDocs(query(collection(db, 'tenants', tenantId, 'sessions'), orderBy('startedAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'tenants', tenantId, 'payments'), orderBy('recordedAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'tenants', tenantId, 'commands'), orderBy('createdAt', 'desc'), limit(100))),
      getDocs(query(collection(db, 'tenants', tenantId, 'expenses'), orderBy('incurredDate', 'desc'), limit(80))),
      getDocs(query(collection(db, 'tenants', tenantId, 'policies'), limit(80))),
      getDocs(query(collection(db, 'users'), where('tenantId', '==', tenantId), limit(50))),
      getDocs(query(collection(db, 'auditLogs'), where('tenantId', '==', tenantId), limit(80))),
      getDocs(query(collection(db, 'notifications'), where('tenantId', '==', tenantId), limit(40))),
    ] as const;

    const [
      tenantSnap,
      branchesSnap,
      workstationsSnap,
      packagesSnap,
      sessionsSnap,
      paymentsSnap,
      commandsSnap,
      expensesSnap,
      policiesSnap,
      staffSnap,
      auditSnap,
      notifSnap,
    ] = await Promise.all(queries);

    let customers: Customer[] = [];
    if (includeCustomers) {
      try {
        const custSnap = await getDocs(query(collection(db, 'tenants', tenantId, 'customers'), limit(100)));
        customers = custSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) }));
      } catch {
        // Expected when Super Admin inspects a tenant they do not own (Privacy Boundary!)
        customers = [];
      }
    }

    return {
      tenant: tenantSnap.exists()
        ? ({ id: tenantSnap.id, ...(tenantSnap.data() as Omit<Tenant, 'id'>) } as Tenant)
        : null,
      branches: branchesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Branch, 'id'>) })),
      workstations: workstationsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Workstation, 'id'>) }))
        .sort((a, b) => a.computerNumber - b.computerNumber),
      packages: packagesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PricingPackage, 'id'>) })),
      customers,
      sessions: sessionsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SessionRecord, 'id'>) })),
      payments: paymentsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, 'id'>) })),
      commands: commandsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkstationCommand, 'id'>) })),
      expenses: expensesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ExpenseRecord, 'id'>) })),
      policies: policiesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<PolicyRule, 'id'>) })),
      staff: staffSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<UserProfile, 'id'>) })),
      auditLogs: auditSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AuditLog, 'id'>) }))
        .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || '')),
      notifications: notifSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PlatformNotification, 'id'>),
      })),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `tenants/${tenantId}`);
  }
}

export async function createTenantBranch(tenantId: string, branch: Omit<Branch, 'id' | 'tenantId'>) {
  const id = makeId('br');
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'branches', id), {
      tenantId,
      ...branch,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/branches/${id}`);
  }
}

export async function createTenantWorkstation(
  tenantId: string,
  ws: Omit<Workstation, 'id' | 'tenantId'>
) {
  const id = makeId('ws');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'workstations', id), {
      tenantId,
      ...ws,
      createdAt: now,
      updatedAt: now,
    });
    await recordAuditLog({
      tenantId,
      actorRole: 'BUSINESS_OWNER',
      action: 'WORKSTATION_REGISTERED',
      resourceType: 'workstations',
      resourceId: id,
      severity: 'INFO',
      details: `Registered PC-${ws.computerNumber} (${ws.name}, UID=${ws.deviceUid}).`,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/workstations/${id}`);
  }
}

export async function createPricingPackage(
  tenantId: string,
  pkg: Omit<PricingPackage, 'id' | 'tenantId'>
) {
  const id = makeId('pkg');
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'pricingPackages', id), {
      tenantId,
      ...pkg,
      createdAt: new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/pricingPackages/${id}`);
  }
}

export async function createCustomerRecord(
  tenantId: string,
  cust: Omit<Customer, 'id' | 'tenantId'>
) {
  const id = makeId('cust');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'customers', id), {
      tenantId,
      ...cust,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/customers/${id}`);
  }
}

export async function topUpCustomerBalance(
  tenantId: string,
  customer: Customer,
  amount: number,
  currency: string,
  method: PaymentRecord['method'],
  reference: string
) {
  const now = new Date().toISOString();
  const payId = makeId('pay');
  const user = auth.currentUser;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'tenants', tenantId, 'customers', customer.id), {
      prepaidBalance: Number((customer.prepaidBalance + amount).toFixed(2)),
      updatedAt: now,
    });
    batch.set(doc(db, 'tenants', tenantId, 'payments', payId), {
      tenantId,
      scope: 'PREPAID_TOPUP',
      customerName: customer.fullName,
      attendantUid: user?.uid || '',
      attendantName: user?.displayName || user?.email || 'Operator',
      amount,
      currency,
      method,
      reference,
      idempotencyKey: `topup-${customer.id}-${Date.now()}`,
      status: 'COMPLETED',
      recordedAt: now,
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${tenantId}/customers/${customer.id}`);
  }
}

export async function createStaffMember(
  tenantId: string,
  staff: { displayName: string; email: string; role: 'BRANCH_MANAGER' | 'ATTENDANT'; branchId: string }
) {
  const id = makeId('usr');
  const now = new Date().toISOString();
  try {
    await setDoc(doc(db, 'users', id), {
      uid: id,
      email: staff.email,
      displayName: staff.displayName,
      role: staff.role,
      tenantId,
      branchId: staff.branchId,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${id}`);
  }
}

export async function createExpenseRecord(
  tenantId: string,
  expense: Omit<ExpenseRecord, 'id' | 'tenantId'>
) {
  const id = makeId('exp');
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'expenses', id), {
      tenantId,
      ...expense,
      createdAt: new Date().toISOString(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/expenses/${id}`);
  }
}

export async function createPolicyRule(
  tenantId: string,
  rule: Omit<PolicyRule, 'id' | 'tenantId'>
) {
  const id = makeId('pol');
  try {
    await setDoc(doc(db, 'tenants', tenantId, 'policies', id), {
      tenantId,
      ...rule,
      version: 1,
      deploymentStatus: 'DEPLOYED',
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser?.email || 'Owner',
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tenants/${tenantId}/policies/${id}`);
  }
}

export async function rollbackPolicyRule(tenantId: string, policy: PolicyRule) {
  try {
    await updateDoc(doc(db, 'tenants', tenantId, 'policies', policy.id), {
      enabled: !policy.enabled,
      deploymentStatus: 'ROLLED_BACK',
      version: (policy.version || 1) + 1,
      previousAction: policy.action,
      updatedAt: new Date().toISOString(),
      updatedBy: auth.currentUser?.email || 'Owner',
    });
    await recordAuditLog({
      tenantId,
      actorRole: 'BUSINESS_OWNER',
      action: 'POLICY_ROLLED_BACK',
      resourceType: 'policies',
      resourceId: policy.id,
      severity: 'WARNING',
      details: `Rolled back ${policy.policyType} policy for "${policy.target}" (${policy.scope || 'GLOBAL'}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tenants/${tenantId}/policies/${policy.id}`);
  }
}

export async function deletePolicyRule(tenantId: string, policyId: string) {
  try {
    await deleteDoc(doc(db, 'tenants', tenantId, 'policies', policyId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `tenants/${tenantId}/policies/${policyId}`);
  }
}

/**
 * Atomic Firestore persistence for Payment + Authorised Session + Workstation state + Signed Command Log.
 */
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
  const user = auth.currentUser;
  const now = new Date();
  const nowIso = now.toISOString();
  const expiresIso = new Date(now.getTime() + params.allocatedMinutes * 60 * 1000).toISOString();
  const sessionId = makeId('ses');
  const paymentId = makeId('pay');

  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'tenants', params.tenantId, 'sessions', sessionId), {
      tenantId: params.tenantId,
      branchId: params.workstation.branchId,
      workstationId: params.workstation.id,
      workstationName: params.workstation.name,
      deviceUid: params.workstation.deviceUid,
      customerId: params.customer?.id || '',
      customerName: params.customer?.fullName || 'Walk-in Customer',
      attendantUid: user?.uid || '',
      attendantName: user?.displayName || user?.email || 'Attendant',
      packageName: params.packageName,
      billingType: params.billingType,
      allocatedMinutes: params.allocatedMinutes,
      graceMinutes: params.graceMinutes,
      remainingSeconds: params.allocatedMinutes * 60,
      amountCharged: params.amountCharged,
      paymentMethod: params.paymentMethod,
      paymentReference: params.paymentReference,
      idempotencyKey: params.idempotencyKey,
      status: 'ACTIVE',
      startedAt: nowIso,
      expiresAt: expiresIso,
      updatedAt: nowIso,
    });

    batch.set(doc(db, 'tenants', params.tenantId, 'payments', paymentId), {
      tenantId: params.tenantId,
      branchId: params.workstation.branchId,
      scope: 'SESSION',
      sessionId,
      workstationId: params.workstation.id,
      attendantUid: user?.uid || '',
      attendantName: user?.displayName || user?.email || 'Attendant',
      customerName: params.customer?.fullName || 'Walk-in Customer',
      amount: params.amountCharged,
      currency: params.currency,
      method: params.paymentMethod,
      reference: params.paymentReference,
      idempotencyKey: params.idempotencyKey,
      status: 'COMPLETED',
      recordedAt: nowIso,
    });

    batch.update(doc(db, 'tenants', params.tenantId, 'workstations', params.workstation.id), {
      lockState: 'UNLOCKED',
      activeSessionId: sessionId,
      currentCustomerName: params.customer?.fullName || 'Walk-in Customer',
      remainingSeconds: params.allocatedMinutes * 60,
      paymentStatus:
        params.paymentMethod === 'COMPLIMENTARY'
          ? 'COMPLIMENTARY'
          : params.paymentMethod === 'PREPAID'
            ? 'PREPAID'
            : 'PAID',
      updatedAt: nowIso,
    });

    batch.set(doc(db, 'tenants', params.tenantId, 'commands', params.command.commandId), {
      commandId: params.command.commandId,
      tenantId: params.tenantId,
      workstationId: params.workstation.id,
      workstationName: params.workstation.name,
      deviceUid: params.workstation.deviceUid,
      commandType: 'START_SESSION',
      status: params.command.status,
      requestedByUid: user?.uid || 'operator',
      requestedByName: user?.displayName || user?.email || 'Attendant',
      nonce: params.command.nonce,
      signature: params.command.signature,
      payloadSummary: `${params.allocatedMinutes}m / ${params.currency} ${params.amountCharged} (${params.paymentMethod})`,
      createdAt: nowIso,
      expiresAt: params.command.expiresAt,
    });

    if (params.customer && params.paymentMethod === 'PREPAID') {
      batch.update(doc(db, 'tenants', params.tenantId, 'customers', params.customer.id), {
        prepaidBalance: Math.max(0, Number((params.customer.prepaidBalance - params.amountCharged).toFixed(2))),
        totalSessions: (params.customer.totalSessions || 0) + 1,
        updatedAt: nowIso,
      });
    } else if (params.customer) {
      batch.update(doc(db, 'tenants', params.tenantId, 'customers', params.customer.id), {
        totalSessions: (params.customer.totalSessions || 0) + 1,
        updatedAt: nowIso,
      });
    }

    await batch.commit();

    await recordAuditLog({
      tenantId: params.tenantId,
      actorRole: 'ATTENDANT',
      action: 'SESSION_STARTED_AND_UNLOCKED',
      resourceType: 'sessions',
      resourceId: sessionId,
      severity: 'INFO',
      details: `Started ${params.allocatedMinutes}m session on ${params.workstation.name} for ${params.customer?.fullName || 'Walk-in'}. Paid ${params.currency} ${params.amountCharged} via ${params.paymentMethod}.`,
    });

    return { sessionId, paymentId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${params.tenantId}/sessions/${sessionId}`);
  }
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
  const user = auth.currentUser;
  const nowIso = new Date().toISOString();
  try {
    const batch = writeBatch(db);

    batch.set(doc(db, 'tenants', params.tenantId, 'commands', params.command.commandId), {
      commandId: params.command.commandId,
      tenantId: params.tenantId,
      workstationId: params.workstation.id,
      workstationName: params.workstation.name,
      deviceUid: params.workstation.deviceUid,
      commandType: params.command.commandType,
      status: params.command.status,
      requestedByUid: user?.uid || 'operator',
      requestedByName: user?.displayName || user?.email || 'Operator',
      nonce: params.command.nonce,
      signature: params.command.signature,
      payloadSummary: params.command.payloadSummary,
      createdAt: nowIso,
      expiresAt: params.command.expiresAt,
    });

    if (params.workstationUpdates) {
      batch.update(doc(db, 'tenants', params.tenantId, 'workstations', params.workstation.id), {
        ...params.workstationUpdates,
        updatedAt: nowIso,
      });
    }

    if (params.sessionUpdates) {
      batch.update(
        doc(db, 'tenants', params.tenantId, 'sessions', params.sessionUpdates.sessionId),
        {
          ...params.sessionUpdates.updates,
          updatedAt: nowIso,
        }
      );
    }

    if (params.extraPayment && params.extraPayment.amount > 0) {
      const payId = makeId('pay');
      batch.set(doc(db, 'tenants', params.tenantId, 'payments', payId), {
        tenantId: params.tenantId,
        branchId: params.workstation.branchId,
        scope: 'SESSION',
        sessionId: params.sessionUpdates?.sessionId || params.workstation.activeSessionId || '',
        workstationId: params.workstation.id,
        attendantUid: user?.uid || '',
        attendantName: user?.displayName || user?.email || 'Operator',
        customerName: params.workstation.currentCustomerName || 'Walk-in Customer',
        amount: params.extraPayment.amount,
        currency: params.extraPayment.currency,
        method: params.extraPayment.method,
        reference: params.extraPayment.reference,
        idempotencyKey: `ext-${params.command.commandId}`,
        status: 'COMPLETED',
        recordedAt: nowIso,
      });
    }

    await batch.commit();

    await recordAuditLog({
      tenantId: params.tenantId,
      actorRole: 'BUSINESS_OWNER',
      action: `COMMAND_${params.command.commandType}`,
      resourceType: 'workstations',
      resourceId: params.workstation.id,
      severity:
        params.command.commandType === 'SUSPEND' ||
        params.command.commandType === 'SHUTDOWN' ||
        params.command.commandType === 'RESTART'
          ? 'WARNING'
          : 'INFO',
      details: `${params.command.commandType} dispatched to ${params.workstation.name} (${params.command.payloadSummary}).`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tenants/${params.tenantId}/commands`);
  }
}

/**
 * Explicit user-triggered workspace bootstrapper (runs ONLY when user clicks "Initialize Commercial Workspace").
 * Seeds Gadsa Systems subscription plans, 3 independent cyber cafe tenants (active, pending approval, grace/expired),
 * branches, registered Windows 10/11 workstations, packages, sessions, payments, expenses, security policies, and audit logs.
 */
export async function initializeCommercialWorkspace(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required before initializing workspace.');
  const now = new Date();
  const nowIso = now.toISOString();
  const todayStr = nowIso.slice(0, 10);

  try {
    const batch = writeBatch(db);

    // 1. Platform Settings
    batch.set(doc(db, 'platformSettings', 'global'), {
      platformName: 'GADSA Cyber Timer Cloud',
      supportEmail: 'noc@gadsasystems.com',
      defaultGracePeriodDays: 7,
      commandExpirySeconds: 90,
      replayWindowSeconds: 300,
      minAgentVersion: '1.4.0-win',
      requireEmailVerification: true,
      enforceStrictPrivacyBoundary: true,
      updatedAt: nowIso,
    });

    // 2. Subscription Plans
    batch.set(doc(db, 'subscriptionPlans', 'plan_starter_mo'), {
      name: 'Starter Cyber Monthly',
      code: 'STARTER_MONTHLY',
      billingCycle: 'MONTHLY',
      price: 4500,
      currency: 'KES',
      workstationLimit: 15,
      branchLimit: 1,
      userLimit: 4,
      gracePeriodDays: 5,
      reportingTier: 'BASIC',
      deviceControlEnabled: true,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    batch.set(doc(db, 'subscriptionPlans', 'plan_pro_mo'), {
      name: 'Pro Multi-Branch Monthly',
      code: 'PRO_MONTHLY',
      billingCycle: 'MONTHLY',
      price: 11500,
      currency: 'KES',
      workstationLimit: 50,
      branchLimit: 3,
      userLimit: 15,
      gracePeriodDays: 7,
      reportingTier: 'ADVANCED',
      deviceControlEnabled: true,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    batch.set(doc(db, 'subscriptionPlans', 'plan_ent_yr'), {
      name: 'Enterprise Fleet Annual',
      code: 'ENTERPRISE_ANNUAL',
      billingCycle: 'ANNUAL',
      price: 180000,
      currency: 'KES',
      workstationLimit: 250,
      branchLimit: 15,
      userLimit: 60,
      gracePeriodDays: 14,
      reportingTier: 'ENTERPRISE',
      deviceControlEnabled: true,
      active: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    // 3. Three Independent Multi-Tenant Cyber Cafes
    batch.set(doc(db, 'tenants', 'ten_savannah_net'), {
      businessName: 'Savannah Digital Cyber Hub',
      slug: 'savannah-digital-cyber-hub',
      ownerUid: user.uid, // Owned by signed-in user so Owner/Attendant Customer directory works cleanly
      ownerName: 'David Kamau',
      ownerEmail: 'david@savannahcyber.co.ke',
      phone: '+254 712 340 910',
      country: 'Kenya',
      city: 'Nairobi',
      currency: 'KES',
      status: 'ACTIVE',
      planId: 'plan_pro_mo',
      planName: 'Pro Multi-Branch Monthly',
      subscriptionStatus: 'ACTIVE',
      workstationLimit: 50,
      branchLimit: 3,
      userLimit: 15,
      monthlyFee: 11500,
      gracePeriodDays: 7,
      welcomeMessage: 'Welcome to Savannah Digital Cyber Hub! Visit the counter to activate your workstation.',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    batch.set(doc(db, 'tenants', 'ten_rift_esports'), {
      businessName: 'Rift Valley Tech Lounge',
      slug: 'rift-valley-tech-lounge',
      ownerUid: 'external_owner_rift',
      ownerName: 'Grace Chebet',
      ownerEmail: 'grace@rifttechlounge.co.ke',
      phone: '+254 720 884 112',
      country: 'Kenya',
      city: 'Nakuru',
      currency: 'KES',
      status: 'PENDING_APPROVAL',
      planId: 'plan_starter_mo',
      planName: 'Starter Cyber Monthly',
      subscriptionStatus: 'TRIAL',
      workstationLimit: 15,
      branchLimit: 1,
      userLimit: 4,
      monthlyFee: 4500,
      gracePeriodDays: 5,
      welcomeMessage: 'Welcome to Rift Valley Tech Lounge.',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    batch.set(doc(db, 'tenants', 'ten_coastal_breeze'), {
      businessName: 'Coastal Express Cyber Cafe',
      slug: 'coastal-express-cyber',
      ownerUid: 'external_owner_coast',
      ownerName: 'Hassan Omar',
      ownerEmail: 'hassan@coastalcyber.co.ke',
      phone: '+254 733 519 044',
      country: 'Kenya',
      city: 'Mombasa',
      currency: 'KES',
      status: 'SUSPENDED',
      planId: 'plan_starter_mo',
      planName: 'Starter Cyber Monthly',
      subscriptionStatus: 'EXPIRED',
      workstationLimit: 15,
      branchLimit: 1,
      userLimit: 4,
      monthlyFee: 4500,
      gracePeriodDays: 5,
      welcomeMessage: 'Welcome to Coastal Express Cyber Cafe.',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    // 4. Subscription Payments
    batch.set(doc(db, 'subscriptionPayments', 'subpay_001'), {
      tenantId: 'ten_savannah_net',
      tenantName: 'Savannah Digital Cyber Hub',
      scope: 'SUBSCRIPTION',
      amount: 11500,
      currency: 'KES',
      method: 'MPESA',
      reference: 'SHK8921PLQ',
      idempotencyKey: 'sub-init-001',
      status: 'COMPLETED',
      recordedAt: nowIso,
    });
    batch.set(doc(db, 'subscriptionPayments', 'subpay_002'), {
      tenantId: 'ten_coastal_breeze',
      tenantName: 'Coastal Express Cyber Cafe',
      scope: 'SUBSCRIPTION',
      amount: 4500,
      currency: 'KES',
      method: 'PAYBILL',
      reference: 'SGH4410KTR',
      idempotencyKey: 'sub-init-002',
      status: 'COMPLETED',
      recordedAt: new Date(now.getTime() - 32 * 86400 * 1000).toISOString(),
    });

    // 5. Branches & Workstations for Tenant A (Savannah Digital Cyber Hub)
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'branches', 'br_cbd'), {
      tenantId: 'ten_savannah_net',
      name: 'Nairobi CBD Moi Avenue',
      code: 'NBO-CBD',
      address: 'Moi Avenue, Bihi Towers 2nd Floor',
      managerName: 'Peter Otieno',
      workstationCapacity: 30,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'branches', 'br_westlands'), {
      tenantId: 'ten_savannah_net',
      name: 'Westlands Study & Print',
      code: 'NBO-WST',
      address: 'Woodvale Grove, Westlands',
      managerName: 'Faith Wanjiku',
      workstationCapacity: 20,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    const workstationsData: Array<Omit<Workstation, 'id'>> = [
      {
        tenantId: 'ten_savannah_net',
        branchId: 'br_cbd',
        computerNumber: 1,
        name: 'PC-01 Front Row',
        deviceUid: 'WIN11-SAV-PC01',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'UNLOCKED',
        activeSessionId: 'ses_active_01',
        currentCustomerName: 'Samuel Mwangi',
        remainingSeconds: 2450,
        paymentStatus: 'PAID',
        lastHeartbeatAt: nowIso,
      },
      {
        tenantId: 'ten_savannah_net',
        branchId: 'br_cbd',
        computerNumber: 2,
        name: 'PC-02 Front Row',
        deviceUid: 'WIN11-SAV-PC02',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        lastHeartbeatAt: nowIso,
      },
      {
        tenantId: 'ten_savannah_net',
        branchId: 'br_cbd',
        computerNumber: 3,
        name: 'PC-03 Design Station',
        deviceUid: 'WIN11-SAV-PC03',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'UNLOCKED',
        activeSessionId: 'ses_active_02',
        currentCustomerName: 'Amina Hassan',
        remainingSeconds: 1120,
        paymentStatus: 'PREPAID',
        hourlyRateOverride: 150,
        lastHeartbeatAt: nowIso,
      },
      {
        tenantId: 'ten_savannah_net',
        branchId: 'br_cbd',
        computerNumber: 4,
        name: 'PC-04 Express Browse',
        deviceUid: 'WIN10-SAV-PC04',
        osVersion: 'Windows 10 Pro 22H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        lastHeartbeatAt: nowIso,
      },
      {
        tenantId: 'ten_savannah_net',
        branchId: 'br_westlands',
        computerNumber: 5,
        name: 'PC-05 Westlands Pod',
        deviceUid: 'WIN11-WST-PC05',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.1-win',
        online: false,
        lockState: 'OFFLINE_LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        lastHeartbeatAt: new Date(now.getTime() - 1800 * 1000).toISOString(),
      },
      {
        tenantId: 'ten_savannah_net',
        branchId: 'br_westlands',
        computerNumber: 6,
        name: 'PC-06 Suspended Unit',
        deviceUid: 'WIN10-WST-PC06',
        osVersion: 'Windows 10 Pro 22H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'SUSPENDED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        lastHeartbeatAt: nowIso,
      },
    ];
    workstationsData.forEach((ws, idx) => {
      batch.set(doc(db, 'tenants', 'ten_savannah_net', 'workstations', `ws_sav_0${idx + 1}`), {
        ...ws,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    });

    // 6. Pricing Packages
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'pricingPackages', 'pkg_30m'), {
      tenantId: 'ten_savannah_net',
      name: 'Express 30 Minutes',
      billingType: 'FIXED_PACKAGE',
      durationMinutes: 30,
      price: 60,
      graceMinutes: 2,
      timeBand: 'ALL_DAY',
      active: true,
      createdAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'pricingPackages', 'pkg_1hr'), {
      tenantId: 'ten_savannah_net',
      name: 'Standard 1 Hour',
      billingType: 'PER_HOUR',
      durationMinutes: 60,
      price: 100,
      graceMinutes: 3,
      timeBand: 'ALL_DAY',
      active: true,
      createdAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'pricingPackages', 'pkg_student'), {
      tenantId: 'ten_savannah_net',
      name: 'Off-Peak Student 2 Hours',
      billingType: 'PROMOTIONAL',
      durationMinutes: 120,
      price: 160,
      graceMinutes: 5,
      timeBand: 'OFF_PEAK',
      active: true,
      createdAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'pricingPackages', 'pkg_permin'), {
      tenantId: 'ten_savannah_net',
      name: 'Flexible Per-Minute',
      billingType: 'PER_MINUTE',
      durationMinutes: 15,
      price: 2,
      graceMinutes: 1,
      timeBand: 'ALL_DAY',
      active: true,
      createdAt: nowIso,
    });

    // 7. Customers (tenant-isolated)
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'customers', 'cust_01'), {
      tenantId: 'ten_savannah_net',
      fullName: 'Samuel Mwangi',
      phone: '+254 701 234 567',
      membershipCode: 'SAV-1001',
      prepaidBalance: 450,
      outstandingBalance: 0,
      totalSessions: 14,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'customers', 'cust_02'), {
      tenantId: 'ten_savannah_net',
      fullName: 'Amina Hassan',
      phone: '+254 718 990 231',
      membershipCode: 'SAV-1002',
      prepaidBalance: 1200,
      outstandingBalance: 0,
      totalSessions: 29,
      status: 'ACTIVE',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    // 8. Active & Completed Sessions + Payments
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'sessions', 'ses_active_01'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_cbd',
      workstationId: 'ws_sav_01',
      workstationName: 'PC-01 Front Row',
      deviceUid: 'WIN11-SAV-PC01',
      customerId: 'cust_01',
      customerName: 'Samuel Mwangi',
      attendantUid: user.uid,
      attendantName: user.displayName || 'Shift Attendant',
      packageName: 'Standard 1 Hour',
      billingType: 'PER_HOUR',
      allocatedMinutes: 60,
      graceMinutes: 3,
      remainingSeconds: 2450,
      amountCharged: 100,
      paymentMethod: 'MPESA',
      paymentReference: 'SHL9921ABX',
      idempotencyKey: 'init-ses-01',
      status: 'ACTIVE',
      startedAt: new Date(now.getTime() - 1150 * 1000).toISOString(),
      expiresAt: new Date(now.getTime() + 2450 * 1000).toISOString(),
      updatedAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'sessions', 'ses_active_02'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_cbd',
      workstationId: 'ws_sav_03',
      workstationName: 'PC-03 Design Station',
      deviceUid: 'WIN11-SAV-PC03',
      customerId: 'cust_02',
      customerName: 'Amina Hassan',
      attendantUid: user.uid,
      attendantName: user.displayName || 'Shift Attendant',
      packageName: 'Off-Peak Student 2 Hours',
      billingType: 'PROMOTIONAL',
      allocatedMinutes: 120,
      graceMinutes: 5,
      remainingSeconds: 1120,
      amountCharged: 160,
      paymentMethod: 'PREPAID',
      paymentReference: 'PREPAID-SAV-1002',
      idempotencyKey: 'init-ses-02',
      status: 'ACTIVE',
      startedAt: new Date(now.getTime() - 6080 * 1000).toISOString(),
      expiresAt: new Date(now.getTime() + 1120 * 1000).toISOString(),
      updatedAt: nowIso,
    });

    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'payments', 'pay_init_01'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_cbd',
      scope: 'SESSION',
      sessionId: 'ses_active_01',
      workstationId: 'ws_sav_01',
      attendantUid: user.uid,
      attendantName: user.displayName || 'Shift Attendant',
      customerName: 'Samuel Mwangi',
      amount: 100,
      currency: 'KES',
      method: 'MPESA',
      reference: 'SHL9921ABX',
      idempotencyKey: 'init-ses-01',
      status: 'COMPLETED',
      recordedAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'payments', 'pay_init_02'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_cbd',
      scope: 'SESSION',
      sessionId: 'ses_active_02',
      workstationId: 'ws_sav_03',
      attendantUid: user.uid,
      attendantName: user.displayName || 'Shift Attendant',
      customerName: 'Amina Hassan',
      amount: 160,
      currency: 'KES',
      method: 'PREPAID',
      reference: 'PREPAID-SAV-1002',
      idempotencyKey: 'init-ses-02',
      status: 'COMPLETED',
      recordedAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'payments', 'pay_init_03'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_westlands',
      scope: 'SESSION',
      workstationId: 'ws_sav_05',
      attendantUid: user.uid,
      attendantName: 'Faith Wanjiku',
      customerName: 'Walk-in Customer',
      amount: 240,
      currency: 'KES',
      method: 'CASH',
      reference: 'CSH-88412',
      idempotencyKey: 'init-ses-03',
      status: 'COMPLETED',
      recordedAt: new Date(now.getTime() - 3600 * 1000).toISOString(),
    });

    // 9. Expenses
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'expenses', 'exp_01'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_cbd',
      category: 'INTERNET',
      description: 'Safaricom Business Fiber 200Mbps Monthly',
      amount: 14500,
      paymentMethod: 'PAYBILL',
      recordedBy: 'David Kamau',
      incurredDate: todayStr,
      createdAt: nowIso,
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'expenses', 'exp_02'), {
      tenantId: 'ten_savannah_net',
      branchId: 'br_cbd',
      category: 'ELECTRICITY',
      description: 'KPLC Commercial Token Top-up',
      amount: 8200,
      paymentMethod: 'MPESA',
      recordedBy: 'David Kamau',
      incurredDate: todayStr,
      createdAt: nowIso,
    });

    // 10. Windows Workstation Security & Application Restriction Policies
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'policies', 'pol_usb'), {
      tenantId: 'ten_savannah_net',
      scope: 'GLOBAL',
      scopeTargetName: 'All Branches & Workstations',
      policyType: 'USB_STORAGE',
      target: 'USBSTOR Mass Storage Driver',
      action: 'BLOCK',
      notes: 'Prevents unauthorized USB flash drives on customer PCs (Windows HKLM USBSTOR=4).',
      enabled: true,
      deploymentStatus: 'ACKNOWLEDGED',
      version: 1,
      acknowledgedCount: 5,
      updatedAt: nowIso,
      updatedBy: user.email || 'Admin',
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'policies', 'pol_install'), {
      tenantId: 'ten_savannah_net',
      scope: 'GLOBAL',
      scopeTargetName: 'All Branches & Workstations',
      policyType: 'SOFTWARE_INSTALL',
      target: 'Windows Installer (DisableMSI) & Non-Admin UAC',
      action: 'RESTRICT',
      notes: 'Blocks customer software installation under managed standard Windows account.',
      enabled: true,
      deploymentStatus: 'ACKNOWLEDGED',
      version: 1,
      acknowledgedCount: 5,
      updatedAt: nowIso,
      updatedBy: user.email || 'Admin',
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'policies', 'pol_app_block'), {
      tenantId: 'ten_savannah_net',
      scope: 'GLOBAL',
      scopeTargetName: 'All Branches & Workstations',
      policyType: 'APP_BLACKLIST',
      target: 'cmd.exe, powershell.exe, regedit.exe, taskmgr.exe',
      action: 'BLOCK',
      notes: 'Blocked via Windows HKCU System policies and AgentService process policy.',
      enabled: true,
      deploymentStatus: 'ACKNOWLEDGED',
      version: 1,
      acknowledgedCount: 5,
      updatedAt: nowIso,
      updatedBy: user.email || 'Admin',
    });
    batch.set(doc(db, 'tenants', 'ten_savannah_net', 'policies', 'pol_web'), {
      tenantId: 'ten_savannah_net',
      scope: 'BRANCH',
      scopeTargetId: 'br_cbd',
      scopeTargetName: 'Nairobi CBD Moi Avenue',
      policyType: 'WEBSITE',
      target: 'torrent-sites.*, proxy-bypass.*, betting-unapproved.*',
      action: 'BLOCK',
      notes: 'Enforced at Windows Firewall / DNS policy layer (never JS browser tricks).',
      enabled: true,
      deploymentStatus: 'DEPLOYED',
      version: 1,
      acknowledgedCount: 4,
      updatedAt: nowIso,
      updatedBy: user.email || 'Admin',
    });

    // 11. Support Ticket & Platform Notifications
    batch.set(doc(db, 'supportTickets', 'tkt_01'), {
      tenantId: 'ten_savannah_net',
      tenantName: 'Savannah Digital Cyber Hub',
      subject: 'PC-05 Westlands heartbeat timeout after ISP switchover',
      priority: 'HIGH',
      status: 'OPEN',
      diagnosticScope: 'NONE',
      diagnosticJustification: '',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    batch.set(doc(db, 'notifications', 'notif_01'), {
      tenantId: 'ten_rift_esports',
      title: 'New Business Registration Pending Approval',
      message: 'Rift Valley Tech Lounge (Nakuru) requested onboarding on Starter Cyber Monthly (15 PCs).',
      category: 'APPROVAL',
      severity: 'INFO',
      read: false,
      createdAt: nowIso,
    });
    batch.set(doc(db, 'notifications', 'notif_02'), {
      tenantId: 'ten_coastal_breeze',
      title: 'Tenant Subscription Expired & Auto-Suspended',
      message: 'Coastal Express Cyber Cafe grace period elapsed. Workstation unlock commands are paused until renewal.',
      category: 'BILLING',
      severity: 'WARNING',
      read: false,
      createdAt: nowIso,
    });

    batch.set(doc(db, 'auditLogs', 'aud_init_01'), {
      tenantId: 'gadsa-platform',
      actorUid: user.uid,
      actorEmail: user.email || '',
      actorRole: 'SUPER_ADMIN',
      action: 'PLATFORM_WORKSPACE_INITIALIZED',
      resourceType: 'tenants',
      resourceId: 'ten_savannah_net',
      severity: 'INFO',
      details: 'Initialized Gadsa Cyber Timer multi-tenant SaaS fleet (3 tenants, 6 registered Windows workstations, security policies).',
      timestamp: nowIso,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'initializeCommercialWorkspace');
  }
}
