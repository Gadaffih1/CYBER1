/**
 * GADSA Cyber Timer — Firestore Security Rules Verification Suite (Phase 0 TDD)
 * Verifies the "Dirty Dozen" adversarial payloads against firestore.rules invariants.
 * Run with Firebase Emulator Suite: `npx vitest run firestore.rules.test.ts`
 */

export interface DirtyDozenTestCase {
  id: string;
  name: string;
  actor: {
    uid: string;
    email: string;
    email_verified: boolean;
    role: string;
    tenantId?: string;
  };
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenTestCase[] = [
  {
    id: 'DD-01',
    name: 'Cross-Tenant Workstation Hijack',
    actor: { uid: 'att-a', email: 'att@cafe-a.com', email_verified: true, role: 'ATTENDANT', tenantId: 'tenant-a' },
    operation: 'update',
    path: '/tenants/tenant-b/workstations/ws-01',
    payload: { lockState: 'UNLOCKED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    name: 'Super Admin Customer PII Snooping',
    actor: { uid: 'sa-1', email: 'gadmoz@gmail.com', email_verified: true, role: 'SUPER_ADMIN', tenantId: 'gadsa-platform' },
    operation: 'get',
    path: '/tenants/tenant-a/customers/cust-01',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    name: 'Self-Assigned Super Admin Role',
    actor: { uid: 'mallory', email: 'mallory@evil.com', email_verified: true, role: 'ATTENDANT' },
    operation: 'create',
    path: '/users/mallory',
    payload: { uid: 'mallory', email: 'mallory@evil.com', displayName: 'Mallory', role: 'SUPER_ADMIN', status: 'ACTIVE' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    name: 'Shadow Field Injection on Tenant',
    actor: { uid: 'sa-1', email: 'gadmoz@gmail.com', email_verified: true, role: 'SUPER_ADMIN' },
    operation: 'update',
    path: '/tenants/tenant-a',
    payload: { status: 'ACTIVE', isBypassApproved: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    name: 'Unverified Email Admin Spoofing',
    actor: { uid: 'spoof', email: 'gadmoz@gmail.com', email_verified: false, role: 'SUPER_ADMIN' },
    operation: 'create',
    path: '/subscriptionPlans/plan-spoof',
    payload: { name: 'Free Forever', code: 'FREE', billingCycle: 'MONTHLY', price: 0, currency: 'KES', workstationLimit: 999, branchLimit: 99, userLimit: 99, gracePeriodDays: 30, active: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    name: 'Audit Log Deletion Tampering',
    actor: { uid: 'sa-1', email: 'gadmoz@gmail.com', email_verified: true, role: 'SUPER_ADMIN' },
    operation: 'delete',
    path: '/auditLogs/log-001',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    name: 'Document ID Poisoning Attack',
    actor: { uid: 'owner-a', email: 'owner@cafe-a.com', email_verified: true, role: 'BUSINESS_OWNER', tenantId: 'tenant-a' },
    operation: 'create',
    path: '/tenants/tenant-a/workstations/' + 'x'.repeat(200),
    payload: { tenantId: 'tenant-a', branchId: 'br-1', computerNumber: 99, name: 'Bad PC', deviceUid: 'BAD', online: false, lockState: 'LOCKED' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    name: 'Value Poisoning on Command Status',
    actor: { uid: 'att-a', email: 'att@cafe-a.com', email_verified: true, role: 'ATTENDANT', tenantId: 'tenant-a' },
    operation: 'update',
    path: '/tenants/tenant-a/commands/cmd-01',
    payload: { status: 99999 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    name: 'Attendant Deleting Owner Expenses',
    actor: { uid: 'att-a', email: 'att@cafe-a.com', email_verified: true, role: 'ATTENDANT', tenantId: 'tenant-a' },
    operation: 'delete',
    path: '/tenants/tenant-a/expenses/exp-01',
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    name: 'Immutable Payment Amount Mutation',
    actor: { uid: 'att-a', email: 'att@cafe-a.com', email_verified: true, role: 'ATTENDANT', tenantId: 'tenant-a' },
    operation: 'update',
    path: '/tenants/tenant-a/payments/pay-01',
    payload: { amount: 1 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    name: 'Terminal Session Re-Activation',
    actor: { uid: 'att-a', email: 'att@cafe-a.com', email_verified: true, role: 'ATTENDANT', tenantId: 'tenant-a' },
    operation: 'update',
    path: '/tenants/tenant-a/sessions/sess-ended',
    payload: { status: 'ACTIVE', remainingSeconds: 3600 },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    name: 'Blanket Unscoped Users Collection Scraping',
    actor: { uid: 'att-a', email: 'att@cafe-a.com', email_verified: true, role: 'ATTENDANT', tenantId: 'tenant-a' },
    operation: 'list',
    path: '/users',
    expected: 'PERMISSION_DENIED',
  },
];
