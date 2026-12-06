export type UserRole = 'SUPER_ADMIN' | 'BUSINESS_OWNER' | 'BRANCH_MANAGER' | 'ATTENDANT';

export type PortalMode = 'SUPER_ADMIN' | 'BUSINESS_OWNER' | 'ATTENDANT' | 'AGENT_CONSOLE';

export interface AttendantPermissions {
  canStartSession: boolean;
  canExtendSession: boolean;
  canPauseResume: boolean;
  canEndSession: boolean;
  canLockUnlock: boolean;
  canManageCustomers: boolean;
  canRestartPc: boolean;
}

export interface UserProfile {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  tenantId?: string;
  branchId?: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
  permissions?: AttendantPermissions;
  createdAt?: string;
  updatedAt?: string;
}

export interface SubscriptionPlan {
  id: string;
  name: string;
  code: string;
  billingCycle: 'MONTHLY' | 'ANNUAL';
  price: number;
  currency: string;
  workstationLimit: number;
  branchLimit: number;
  userLimit: number;
  gracePeriodDays: number;
  reportingTier?: 'BASIC' | 'ADVANCED' | 'ENTERPRISE';
  deviceControlEnabled?: boolean;
  active: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Tenant {
  id: string;
  businessName: string;
  slug: string;
  ownerUid?: string;
  ownerName: string;
  ownerEmail: string;
  phone?: string;
  country?: string;
  city?: string;
  currency?: string;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'SUSPENDED' | 'REJECTED';
  planId?: string;
  planName?: string;
  subscriptionStatus: 'TRIAL' | 'ACTIVE' | 'GRACE_PERIOD' | 'EXPIRED' | 'CANCELLED';
  workstationLimit: number;
  branchLimit: number;
  userLimit?: number;
  monthlyFee?: number;
  gracePeriodDays?: number;
  welcomeMessage?: string;
  rejectionReason?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Branch {
  id: string;
  tenantId: string;
  name: string;
  code: string;
  address?: string;
  managerName?: string;
  workstationCapacity?: number;
  status: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
  createdAt?: string;
}

export interface Workstation {
  id: string;
  tenantId: string;
  branchId: string;
  computerNumber: number;
  name: string;
  deviceUid: string;
  osVersion?: string;
  agentVersion?: string;
  online: boolean;
  lockState: 'LOCKED' | 'UNLOCKED' | 'SUSPENDED' | 'MAINTENANCE' | 'OFFLINE_LOCKED';
  activeSessionId?: string;
  currentCustomerName?: string;
  remainingSeconds?: number;
  paymentStatus?: 'NONE' | 'PAID' | 'PREPAID' | 'COMPLIMENTARY' | 'OVERDUE';
  hourlyRateOverride?: number;
  internetDisabled?: boolean;
  active?: boolean;
  registrationStatus?: 'ENROLLED' | 'PENDING_AGENT' | 'ACTIVE' | 'DEACTIVATED';
  enrolledViaCodeId?: string;
  lastHeartbeatAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface WorkstationInstallCode {
  id: string;
  tenantId: string;
  branchId: string;
  branchName?: string;
  code: string;
  label: string;
  maxUses: number;
  usedCount: number;
  status: 'ACTIVE' | 'REVOKED' | 'EXPIRED' | 'EXHAUSTED';
  expiresAt: string;
  createdByEmail: string;
  createdAt: string;
  revokedAt?: string;
}

export interface PricingPackage {
  id: string;
  tenantId: string;
  branchId?: string;
  workstationId?: string;
  name: string;
  billingType: 'FIXED_PACKAGE' | 'PER_MINUTE' | 'PER_HOUR' | 'PROMOTIONAL' | 'COMPLIMENTARY';
  durationMinutes: number;
  price: number;
  graceMinutes?: number;
  timeBand?: 'ALL_DAY' | 'PEAK' | 'OFF_PEAK' | 'NIGHT_OWL';
  active: boolean;
  createdAt?: string;
}

export interface Customer {
  id: string;
  tenantId: string;
  fullName: string;
  phone?: string;
  membershipCode?: string;
  prepaidBalance: number;
  outstandingBalance: number;
  totalSessions?: number;
  status: 'ACTIVE' | 'BLOCKED';
  createdAt?: string;
  updatedAt?: string;
}

export interface SessionRecord {
  id: string;
  tenantId: string;
  branchId: string;
  workstationId: string;
  workstationName?: string;
  deviceUid?: string;
  customerId?: string;
  customerName?: string;
  attendantUid?: string;
  attendantName?: string;
  packageId?: string;
  packageName?: string;
  billingType?: string;
  allocatedMinutes: number;
  graceMinutes?: number;
  remainingSeconds?: number;
  amountCharged: number;
  paymentMethod: 'CASH' | 'MPESA' | 'PAYBILL' | 'TILL' | 'PREPAID' | 'COMPLIMENTARY' | 'OTHER';
  paymentReference?: string;
  idempotencyKey: string;
  status: 'PENDING_UNLOCK' | 'ACTIVE' | 'PAUSED' | 'EXPIRED' | 'ENDED' | 'SUSPENDED';
  startedAt?: string;
  expiresAt?: string;
  endedAt?: string;
  updatedAt?: string;
}

export interface PaymentRecord {
  id: string;
  tenantId: string;
  tenantName?: string;
  branchId?: string;
  scope: 'SESSION' | 'SUBSCRIPTION' | 'PREPAID_TOPUP' | 'REFUND' | 'REVERSAL';
  sessionId?: string;
  workstationId?: string;
  attendantUid?: string;
  attendantName?: string;
  customerName?: string;
  amount: number;
  currency: string;
  method: 'CASH' | 'MPESA' | 'PAYBILL' | 'TILL' | 'PREPAID' | 'COMPLIMENTARY' | 'BANK_TRANSFER' | 'OTHER';
  reference?: string;
  idempotencyKey: string;
  status: 'COMPLETED' | 'PENDING' | 'REVERSED' | 'REFUNDED';
  recordedAt?: string;
}

export type AdminCommandType =
  | 'LOCK'
  | 'UNLOCK'
  | 'START_SESSION'
  | 'ADD_TIME'
  | 'DEDUCT_TIME'
  | 'PAUSE_TIMER'
  | 'RESUME_TIMER'
  | 'SUSPEND'
  | 'REINSTATE'
  | 'END_SESSION'
  | 'CLOSE_APPLICATION'
  | 'DISABLE_INTERNET'
  | 'RESTORE_INTERNET'
  | 'RESTART'
  | 'SHUTDOWN'
  | 'MAINTENANCE_MODE';

export type CommandStatus =
  | 'Pending'
  | 'Delivered'
  | 'Acknowledged'
  | 'Executing'
  | 'Succeeded'
  | 'Failed'
  | 'Expired';

export interface WorkstationCommand {
  id: string;
  commandId: string;
  tenantId: string;
  workstationId: string;
  workstationName?: string;
  deviceUid: string;
  commandType: AdminCommandType;
  status: CommandStatus;
  requestedByUid: string;
  requestedByName?: string;
  nonce: string;
  signature?: string;
  payloadSummary?: string;
  createdAt?: string;
  expiresAt?: string;
  acknowledgedAt?: string;
  errorDetails?: string;
}

export interface ExpenseRecord {
  id: string;
  tenantId: string;
  branchId?: string;
  category: 'INTERNET' | 'ELECTRICITY' | 'RENT' | 'MAINTENANCE' | 'SALARIES' | 'SOFTWARE' | 'OTHER';
  description: string;
  amount: number;
  paymentMethod?: string;
  recordedBy?: string;
  incurredDate: string;
  createdAt?: string;
}

export interface PolicyRule {
  id: string;
  tenantId: string;
  scope?: 'GLOBAL' | 'BRANCH' | 'WORKSTATION';
  scopeTargetId?: string;
  scopeTargetName?: string;
  policyType:
    | 'APPLICATION'
    | 'APP_WHITELIST'
    | 'APP_BLACKLIST'
    | 'WEBSITE'
    | 'BROWSER'
    | 'USB_STORAGE'
    | 'SOFTWARE_INSTALL'
    | 'WINDOWS_SETTINGS'
    | 'DOWNLOADS'
    | 'INTERNET'
    | 'PRINTING'
    | 'CUSTOMER_ACCOUNT'
    | 'DEVICE';
  target: string;
  action: 'BLOCK' | 'ALLOW' | 'CLOSE_ON_EXPIRE' | 'ENFORCE' | 'RESTRICT';
  notes?: string;
  enabled: boolean;
  deploymentStatus?: 'PENDING' | 'DEPLOYED' | 'ACKNOWLEDGED' | 'ROLLED_BACK';
  version?: number;
  previousAction?: string;
  acknowledgedCount?: number;
  updatedAt?: string;
  updatedBy?: string;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  actorUid: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  details: string;
  timestamp?: string;
}

export interface SupportTicket {
  id: string;
  tenantId: string;
  tenantName: string;
  subject: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'IN_PROGRESS' | 'RESOLVED' | 'CLOSED';
  diagnosticScope?: 'NONE' | 'AGENT_TELEMETRY_ONLY' | 'COMMAND_QUEUE_ONLY';
  diagnosticJustification?: string;
  grantedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface PlatformNotification {
  id: string;
  tenantId: string;
  title: string;
  message: string;
  category: 'BILLING' | 'SECURITY' | 'AGENT' | 'APPROVAL' | 'SYSTEM';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  read: boolean;
  createdAt?: string;
}

export interface PlatformSettings {
  id: string;
  platformName: string;
  supportEmail?: string;
  defaultGracePeriodDays: number;
  commandExpirySeconds: number;
  replayWindowSeconds: number;
  minAgentVersion: string;
  requireEmailVerification?: boolean;
  enforceStrictPrivacyBoundary?: boolean;
  updatedAt?: string;
}
