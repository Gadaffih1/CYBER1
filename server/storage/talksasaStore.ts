import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  hashPassword,
  SADC_SUPER_ADMIN_EMAIL,
  type TalkSasaRole,
  verifyEnvSecret,
  verifyPasswordHash,
} from '../security/talksasaAuth.ts';

export interface StoredAttendantPermissions {
  canStartSession: boolean;
  canExtendSession: boolean;
  canPauseResume: boolean;
  canEndSession: boolean;
  canLockUnlock: boolean;
  canManageCustomers: boolean;
  canRestartPc: boolean;
}

export const DEFAULT_ATTENDANT_PERMISSIONS: StoredAttendantPermissions = {
  canStartSession: true,
  canExtendSession: true,
  canPauseResume: true,
  canEndSession: true,
  canLockUnlock: true,
  canManageCustomers: true,
  canRestartPc: false,
};

export const FULL_MANAGER_PERMISSIONS: StoredAttendantPermissions = {
  canStartSession: true,
  canExtendSession: true,
  canPauseResume: true,
  canEndSession: true,
  canLockUnlock: true,
  canManageCustomers: true,
  canRestartPc: true,
};

export interface StoredInstallCode {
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

export interface StoredUserRecord {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: TalkSasaRole;
  tenantId: string;
  branchId?: string;
  status: 'ACTIVE' | 'SUSPENDED' | 'PENDING';
  permissions?: StoredAttendantPermissions;
  passwordHash?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TalkSasaDataSchema {
  version: number;
  hosting: {
    provider: string;
    host: string;
    region: string;
    storageEngine: string;
    initializedAt: string;
  };
  sadcClaimedAt: string | null;
  platformSettings: {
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
  };
  users: StoredUserRecord[];
  subscriptionPlans: Array<Record<string, unknown> & { id: string }>;
  tenants: Array<Record<string, unknown> & { id: string; ownerUid?: string }>;
  subscriptionPayments: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  supportTickets: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  notifications: Array<Record<string, unknown> & { id: string; tenantId: string; read: boolean }>;
  auditLogs: Array<Record<string, unknown> & { id: string; tenantId: string; timestamp?: string }>;
  branches: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  workstations: Array<Record<string, unknown> & { id: string; tenantId: string; computerNumber: number }>;
  pricingPackages: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  customers: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  sessions: Array<Record<string, unknown> & { id: string; tenantId: string; status: string }>;
  payments: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  commands: Array<Record<string, unknown> & { id: string; commandId: string; tenantId: string }>;
  expenses: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  policies: Array<Record<string, unknown> & { id: string; tenantId: string }>;
  workstationInstallCodes: StoredInstallCode[];
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function resolveDataFilePath(): string {
  const configuredDir = process.env.TALKSASA_DATA_DIR?.trim();
  const baseDir = configuredDir
    ? path.resolve(configuredDir)
    : path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return path.join(baseDir, 'talksasa-datastore.json');
}

function buildSeedState(): TalkSasaDataSchema {
  const now = new Date();
  const nowIso = now.toISOString();
  const todayStr = nowIso.slice(0, 10);
  const yesterdayStr = new Date(now.getTime() - 86400000).toISOString().slice(0, 10);
  const oneHourAgo = new Date(now.getTime() - 3600000).toISOString();
  const inFortyMins = new Date(now.getTime() + 40 * 60000).toISOString();
  const talksasaHost = process.env.TALKSASA_HOST?.trim() || 'talksasa-primary.gadsasystems.co.ke';
  const talksasaRegion = process.env.TALKSASA_SERVER_REGION?.trim() || 'Nairobi-DC1 (TalkSasa)';

  return {
    version: 1,
    hosting: {
      provider: 'TalkSasa Host & Servers',
      host: talksasaHost,
      region: talksasaRegion,
      storageEngine: process.env.DATABASE_URL ? 'PostgreSQL (TalkSasa Host)' : 'TalkSasa Server Persistent Store',
      initializedAt: nowIso,
    },
    sadcClaimedAt: null,
    platformSettings: {
      id: 'global',
      platformName: 'GADSA Cyber Timer Cloud',
      supportEmail: SADC_SUPER_ADMIN_EMAIL,
      defaultGracePeriodDays: 7,
      commandExpirySeconds: 90,
      replayWindowSeconds: 300,
      minAgentVersion: '1.4.0-win',
      requireEmailVerification: true,
      enforceStrictPrivacyBoundary: true,
      updatedAt: nowIso,
    },
    users: [
      {
        id: 'superadmin_sadc',
        uid: 'superadmin_sadc',
        email: SADC_SUPER_ADMIN_EMAIL,
        displayName: 'Gadsa SADC Super Admin',
        role: 'SUPER_ADMIN',
        tenantId: 'gadsa-platform',
        status: 'ACTIVE',
        passwordHash: null, // Set via process.env.GADSA_SUPER_ADMIN_PASSWORD or one-time SADC claim
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'usr_savannah_mgr',
        uid: 'usr_savannah_mgr',
        email: 'grace@savannahnet.co.ke',
        displayName: 'Grace Wanjiku',
        role: 'BRANCH_MANAGER',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        status: 'ACTIVE',
        passwordHash: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'usr_savannah_att',
        uid: 'usr_savannah_att',
        email: 'brian@savannahnet.co.ke',
        displayName: 'Brian Otieno',
        role: 'ATTENDANT',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        status: 'ACTIVE',
        passwordHash: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    subscriptionPlans: [
      {
        id: 'plan_starter_mo',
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
      },
      {
        id: 'plan_pro_mo',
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
      },
      {
        id: 'plan_ent_yr',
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
      },
    ],
    tenants: [
      {
        id: 'ten_savannah_net',
        businessName: 'Savannah Net Hub Ltd',
        slug: 'savannah-net-hub',
        ownerUid: 'superadmin_sadc',
        ownerName: 'Samuel Mwangi',
        ownerEmail: 'owner@savannahnet.co.ke',
        phone: '+254 712 440 881',
        city: 'Nairobi',
        country: 'Kenya',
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
        welcomeMessage:
          'Welcome to Savannah Net Hub. Pay at the front desk with your PC number to begin your high-speed session.',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ten_rift_esports',
        businessName: 'Rift Valley Esports & Cyber',
        slug: 'rift-valley-esports',
        ownerUid: 'owner_rift_external',
        ownerName: 'Faith Chebet',
        ownerEmail: 'faith@riftesports.co.ke',
        phone: '+254 720 889 124',
        city: 'Eldoret',
        country: 'Kenya',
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
        welcomeMessage: 'Welcome to Rift Valley Esports & Cyber.',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ten_coastal_breeze',
        businessName: 'Coastal Breeze Digital Cafe',
        slug: 'coastal-breeze-digital',
        ownerUid: 'owner_coastal_external',
        ownerName: 'Hassan Juma',
        ownerEmail: 'hassan@coastalbreeze.co.ke',
        phone: '+254 733 512 009',
        city: 'Mombasa',
        country: 'Kenya',
        currency: 'KES',
        status: 'ACTIVE',
        planId: 'plan_starter_mo',
        planName: 'Starter Cyber Monthly',
        subscriptionStatus: 'EXPIRED',
        workstationLimit: 15,
        branchLimit: 1,
        userLimit: 4,
        monthlyFee: 4500,
        gracePeriodDays: 5,
        welcomeMessage: 'Welcome to Coastal Breeze Digital Cafe.',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    subscriptionPayments: [
      {
        id: 'subpay_sav_01',
        tenantId: 'ten_savannah_net',
        tenantName: 'Savannah Net Hub Ltd',
        scope: 'SUBSCRIPTION',
        amount: 11500,
        currency: 'KES',
        method: 'MPESA',
        reference: 'SJK84M21XP',
        idempotencyKey: 'seed-sub-sav-01',
        status: 'COMPLETED',
        recordedAt: nowIso,
      },
      {
        id: 'subpay_cst_01',
        tenantId: 'ten_coastal_breeze',
        tenantName: 'Coastal Breeze Digital Cafe',
        scope: 'SUBSCRIPTION',
        amount: 4500,
        currency: 'KES',
        method: 'PAYBILL',
        reference: 'SJH39K10LM',
        idempotencyKey: 'seed-sub-cst-01',
        status: 'COMPLETED',
        recordedAt: yesterdayStr + 'T09:15:00.000Z',
      },
    ],
    supportTickets: [
      {
        id: 'tkt_sav_agent01',
        tenantId: 'ten_savannah_net',
        tenantName: 'Savannah Net Hub Ltd',
        subject: 'PC-04 Windows Firewall policy sync check after 23H2 update',
        priority: 'MEDIUM',
        status: 'OPEN',
        diagnosticScope: 'NONE',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    notifications: [
      {
        id: 'notif_server_ready',
        tenantId: 'ALL',
        title: 'Server Infrastructure Active',
        message:
          'All GADSA Cyber Timer data, settings, access controls, and authentication are active and managed on dedicated servers.',
        category: 'SYSTEM',
        severity: 'INFO',
        read: false,
        createdAt: nowIso,
      },
      {
        id: 'notif_coastal_exp',
        tenantId: 'ten_coastal_breeze',
        title: 'Subscription Renewal Due',
        message: 'Coastal Breeze Digital Cafe subscription is past due and currently in grace period.',
        category: 'BILLING',
        severity: 'WARNING',
        read: false,
        createdAt: nowIso,
      },
    ],
    auditLogs: [
      {
        id: 'aud_server_boot',
        tenantId: 'gadsa-platform',
        actorUid: 'superadmin_sadc',
        actorEmail: SADC_SUPER_ADMIN_EMAIL,
        actorRole: 'SUPER_ADMIN',
        action: 'PLATFORM_HOST_INITIALIZED',
        resourceType: 'platformSettings',
        resourceId: 'global',
        severity: 'INFO',
        details: `Seeded platform datastore with SADC Super Admin (${SADC_SUPER_ADMIN_EMAIL}) and commercial tenants.`,
        timestamp: nowIso,
      },
    ],
    branches: [
      {
        id: 'br_sav_cbd',
        tenantId: 'ten_savannah_net',
        name: 'Nairobi CBD Moi Avenue',
        code: 'NBO-CBD',
        address: 'Moi Avenue, Bazaar Plaza 2nd Floor',
        managerName: 'Grace Wanjiku',
        workstationCapacity: 30,
        status: 'ACTIVE',
        createdAt: nowIso,
      },
      {
        id: 'br_sav_west',
        tenantId: 'ten_savannah_net',
        name: 'Westlands Sarit Wing',
        code: 'NBO-WST',
        address: 'Westlands Commercial Centre',
        managerName: 'Peter Kamau',
        workstationCapacity: 20,
        status: 'ACTIVE',
        createdAt: nowIso,
      },
      {
        id: 'br_cst_nyali',
        tenantId: 'ten_coastal_breeze',
        name: 'Nyali Links Plaza',
        code: 'MBA-NYL',
        address: 'Links Road, Nyali',
        managerName: 'Hassan Juma',
        workstationCapacity: 15,
        status: 'ACTIVE',
        createdAt: nowIso,
      },
    ],
    workstations: [
      {
        id: 'ws_sav_01',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        computerNumber: 1,
        name: 'PC-01',
        deviceUid: 'WIN-SAV-CBD-001',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'UNLOCKED',
        activeSessionId: 'ses_sav_live01',
        currentCustomerName: 'Kevin Omondi',
        remainingSeconds: 2400,
        paymentStatus: 'PAID',
        internetDisabled: false,
        lastHeartbeatAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ws_sav_02',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        computerNumber: 2,
        name: 'PC-02',
        deviceUid: 'WIN-SAV-CBD-002',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        internetDisabled: false,
        lastHeartbeatAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ws_sav_03',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        computerNumber: 3,
        name: 'PC-03',
        deviceUid: 'WIN-SAV-CBD-003',
        osVersion: 'Windows 10 Pro 22H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        internetDisabled: false,
        lastHeartbeatAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ws_sav_04',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_west',
        computerNumber: 4,
        name: 'PC-04',
        deviceUid: 'WIN-SAV-WST-004',
        osVersion: 'Windows 11 Pro 23H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'SUSPENDED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        internetDisabled: true,
        lastHeartbeatAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ws_sav_05',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_west',
        computerNumber: 5,
        name: 'PC-05',
        deviceUid: 'WIN-SAV-WST-005',
        osVersion: 'Windows 10 Pro 22H2',
        agentVersion: '1.4.1-win',
        online: false,
        lockState: 'OFFLINE_LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        internetDisabled: false,
        lastHeartbeatAt: oneHourAgo,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'ws_cst_01',
        tenantId: 'ten_coastal_breeze',
        branchId: 'br_cst_nyali',
        computerNumber: 1,
        name: 'NYL-PC-01',
        deviceUid: 'WIN-CST-NYL-001',
        osVersion: 'Windows 10 Pro 22H2',
        agentVersion: '1.4.2-win',
        online: true,
        lockState: 'LOCKED',
        remainingSeconds: 0,
        paymentStatus: 'NONE',
        internetDisabled: false,
        lastHeartbeatAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    pricingPackages: [
      {
        id: 'pkg_sav_30m',
        tenantId: 'ten_savannah_net',
        name: '30 Minutes Express',
        billingType: 'FIXED_PACKAGE',
        durationMinutes: 30,
        price: 50,
        graceMinutes: 2,
        timeBand: 'ALL_DAY',
        active: true,
        createdAt: nowIso,
      },
      {
        id: 'pkg_sav_60m',
        tenantId: 'ten_savannah_net',
        name: '1 Hour Standard',
        billingType: 'PER_HOUR',
        durationMinutes: 60,
        price: 90,
        graceMinutes: 3,
        timeBand: 'ALL_DAY',
        active: true,
        createdAt: nowIso,
      },
      {
        id: 'pkg_sav_180m',
        tenantId: 'ten_savannah_net',
        name: '3 Hours Productivity Bundle',
        billingType: 'PROMOTIONAL',
        durationMinutes: 180,
        price: 220,
        graceMinutes: 5,
        timeBand: 'OFF_PEAK',
        active: true,
        createdAt: nowIso,
      },
      {
        id: 'pkg_sav_permin',
        tenantId: 'ten_savannah_net',
        name: 'Per-Minute Flex',
        billingType: 'PER_MINUTE',
        durationMinutes: 15,
        price: 30,
        graceMinutes: 1,
        timeBand: 'ALL_DAY',
        active: true,
        createdAt: nowIso,
      },
    ],
    customers: [
      {
        id: 'cust_sav_01',
        tenantId: 'ten_savannah_net',
        fullName: 'Kevin Omondi',
        phone: '+254 701 334 902',
        membershipCode: 'SAV-1001',
        prepaidBalance: 450,
        outstandingBalance: 0,
        totalSessions: 14,
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'cust_sav_02',
        tenantId: 'ten_savannah_net',
        fullName: 'Mercy Njeri',
        phone: '+254 722 981 440',
        membershipCode: 'SAV-1002',
        prepaidBalance: 1200,
        outstandingBalance: 0,
        totalSessions: 29,
        status: 'ACTIVE',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    sessions: [
      {
        id: 'ses_sav_live01',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        workstationId: 'ws_sav_01',
        workstationName: 'PC-01',
        deviceUid: 'WIN-SAV-CBD-001',
        customerId: 'cust_sav_01',
        customerName: 'Kevin Omondi',
        attendantUid: 'usr_savannah_att',
        attendantName: 'Brian Otieno',
        packageName: '1 Hour Standard',
        billingType: 'PER_HOUR',
        allocatedMinutes: 60,
        graceMinutes: 3,
        remainingSeconds: 2400,
        amountCharged: 90,
        paymentMethod: 'MPESA',
        paymentReference: 'SKL91D44TY',
        idempotencyKey: 'seed-ses-01',
        status: 'ACTIVE',
        startedAt: oneHourAgo,
        expiresAt: inFortyMins,
        updatedAt: nowIso,
      },
      {
        id: 'ses_sav_done02',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        workstationId: 'ws_sav_02',
        workstationName: 'PC-02',
        deviceUid: 'WIN-SAV-CBD-002',
        customerId: 'cust_sav_02',
        customerName: 'Mercy Njeri',
        attendantUid: 'usr_savannah_att',
        attendantName: 'Brian Otieno',
        packageName: '3 Hours Productivity Bundle',
        billingType: 'PROMOTIONAL',
        allocatedMinutes: 180,
        graceMinutes: 5,
        remainingSeconds: 0,
        amountCharged: 220,
        paymentMethod: 'PREPAID',
        paymentReference: 'PREP-1002',
        idempotencyKey: 'seed-ses-02',
        status: 'ENDED',
        startedAt: yesterdayStr + 'T10:00:00.000Z',
        expiresAt: yesterdayStr + 'T13:00:00.000Z',
        endedAt: yesterdayStr + 'T12:58:00.000Z',
        updatedAt: yesterdayStr + 'T12:58:00.000Z',
      },
    ],
    payments: [
      {
        id: 'pay_sav_01',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        scope: 'SESSION',
        sessionId: 'ses_sav_live01',
        workstationId: 'ws_sav_01',
        attendantUid: 'usr_savannah_att',
        attendantName: 'Brian Otieno',
        customerName: 'Kevin Omondi',
        amount: 90,
        currency: 'KES',
        method: 'MPESA',
        reference: 'SKL91D44TY',
        idempotencyKey: 'seed-pay-01',
        status: 'COMPLETED',
        recordedAt: nowIso,
      },
      {
        id: 'pay_sav_02',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        scope: 'SESSION',
        sessionId: 'ses_sav_done02',
        workstationId: 'ws_sav_02',
        attendantUid: 'usr_savannah_att',
        attendantName: 'Brian Otieno',
        customerName: 'Mercy Njeri',
        amount: 220,
        currency: 'KES',
        method: 'PREPAID',
        reference: 'PREP-1002',
        idempotencyKey: 'seed-pay-02',
        status: 'COMPLETED',
        recordedAt: yesterdayStr + 'T10:00:00.000Z',
      },
    ],
    commands: [
      {
        id: 'cmd_seed_sav_01',
        commandId: 'cmd_seed_sav_01',
        tenantId: 'ten_savannah_net',
        workstationId: 'ws_sav_01',
        workstationName: 'PC-01',
        deviceUid: 'WIN-SAV-CBD-001',
        commandType: 'START_SESSION',
        status: 'Succeeded',
        requestedByUid: 'usr_savannah_att',
        requestedByName: 'Brian Otieno',
        nonce: 'seednonce001a9c2',
        payloadSummary: '60m / KES 90 (MPESA)',
        createdAt: oneHourAgo,
        acknowledgedAt: oneHourAgo,
      },
    ],
    expenses: [
      {
        id: 'exp_sav_fiber',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        category: 'INTERNET',
        description: 'Dedicated 200Mbps Fiber Uplink — Monthly',
        amount: 12500,
        paymentMethod: 'BANK_TRANSFER',
        recordedBy: 'Samuel Mwangi',
        incurredDate: todayStr,
        createdAt: nowIso,
      },
      {
        id: 'exp_sav_power',
        tenantId: 'ten_savannah_net',
        branchId: 'br_sav_cbd',
        category: 'ELECTRICITY',
        description: 'KPLC Commercial Token Top-Up',
        amount: 6400,
        paymentMethod: 'MPESA',
        recordedBy: 'Grace Wanjiku',
        incurredDate: yesterdayStr,
        createdAt: nowIso,
      },
    ],
    policies: [
      {
        id: 'pol_sav_usb',
        tenantId: 'ten_savannah_net',
        scope: 'GLOBAL',
        policyType: 'USB_STORAGE',
        target: 'USBSTOR Mass Storage Devices',
        action: 'BLOCK',
        notes: 'Enforced via Windows Registry USBSTOR Start=4 by GADSA.CyberTimer.WindowsPolicy',
        enabled: true,
        deploymentStatus: 'ACKNOWLEDGED',
        version: 1,
        acknowledgedCount: 4,
        updatedAt: nowIso,
        updatedBy: SADC_SUPER_ADMIN_EMAIL,
      },
      {
        id: 'pol_sav_install',
        tenantId: 'ten_savannah_net',
        scope: 'GLOBAL',
        policyType: 'SOFTWARE_INSTALL',
        target: 'Windows Installer (msiexec.exe & setup.exe)',
        action: 'RESTRICT',
        notes: 'Blocks unauthorized customer installs on standard kiosk accounts',
        enabled: true,
        deploymentStatus: 'ACKNOWLEDGED',
        version: 1,
        acknowledgedCount: 4,
        updatedAt: nowIso,
        updatedBy: SADC_SUPER_ADMIN_EMAIL,
      },
    ],
    workstationInstallCodes: [],
  };
}

class TalkSasaPersistentStore {
  private readonly filePath: string;
  private state: TalkSasaDataSchema;

  constructor() {
    this.filePath = resolveDataFilePath();
    this.state = this.loadOrSeed();
  }

  private loadOrSeed(): TalkSasaDataSchema {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as TalkSasaDataSchema;
        if (parsed && Array.isArray(parsed.tenants) && Array.isArray(parsed.users)) {
          if (!Array.isArray(parsed.workstationInstallCodes)) {
            parsed.workstationInstallCodes = [];
          }
          return parsed;
        }
      }
    } catch (err) {
      console.error('Datastore read error; initializing fresh seed:', err);
    }
    const seeded = buildSeedState();
    this.state = seeded;
    this.persist();
    return seeded;
  }

  private persist(): void {
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }

  public getAuthStatus() {
    const envConfigured = Boolean(process.env.GADSA_SUPER_ADMIN_PASSWORD?.trim());
    const sadcUser = this.state.users.find((u) => u.email.toLowerCase() === SADC_SUPER_ADMIN_EMAIL);
    const claimed = Boolean(sadcUser?.passwordHash);
    return {
      hostingProvider: this.state.hosting.provider,
      talksasaHost: this.state.hosting.host,
      talksasaRegion: this.state.hosting.region,
      storageEngine: this.state.hosting.storageEngine,
      superAdminEmail: SADC_SUPER_ADMIN_EMAIL,
      configuredViaEnv: envConfigured,
      claimed,
      requiresFirstRunClaim: !envConfigured && !claimed,
    };
  }

  /**
   * One-time atomic first-run SADC Super Admin claim route.
   * Locks permanently once claimed or whenever GADSA_SUPER_ADMIN_PASSWORD env var is configured.
   */
  public claimSadcSuperAdmin(email: string, password: string): StoredUserRecord {
    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail !== SADC_SUPER_ADMIN_EMAIL) {
      throw new Error(`First-run setup is restricted to ${SADC_SUPER_ADMIN_EMAIL}.`);
    }
    if (process.env.GADSA_SUPER_ADMIN_PASSWORD?.trim()) {
      throw new Error('Super Admin password is already configured via server environment variables.');
    }

    let sadcUser = this.state.users.find((u) => u.email.toLowerCase() === SADC_SUPER_ADMIN_EMAIL);
    if (sadcUser?.passwordHash) {
      throw new Error('SADC Super Admin account has already been claimed. Use Sign In instead.');
    }

    const nowIso = new Date().toISOString();
    const hashed = hashPassword(password);
    if (!sadcUser) {
      sadcUser = {
        id: 'superadmin_sadc',
        uid: 'superadmin_sadc',
        email: SADC_SUPER_ADMIN_EMAIL,
        displayName: 'Gadsa SADC Super Admin',
        role: 'SUPER_ADMIN',
        tenantId: 'gadsa-platform',
        status: 'ACTIVE',
        passwordHash: hashed,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      this.state.users.unshift(sadcUser);
    } else {
      sadcUser.passwordHash = hashed;
      sadcUser.status = 'ACTIVE';
      sadcUser.updatedAt = nowIso;
    }

    this.state.sadcClaimedAt = nowIso;
    this.appendAuditInternal({
      tenantId: 'gadsa-platform',
      actorUid: sadcUser.uid,
      actorEmail: sadcUser.email,
      actorRole: 'SUPER_ADMIN',
      action: 'SADC_SUPER_ADMIN_CLAIMED',
      resourceType: 'users',
      resourceId: sadcUser.uid,
      severity: 'WARNING',
      details: `First-run scrypt password claimed for ${SADC_SUPER_ADMIN_EMAIL}.`,
    });
    this.persist();
    return sadcUser;
  }

  public authenticateCredentials(email: string, password: string): StoredUserRecord | null {
    const cleanEmail = email.trim().toLowerCase();
    const user = this.state.users.find((u) => u.email.toLowerCase() === cleanEmail);
    if (!user || user.status !== 'ACTIVE') return null;

    if (cleanEmail === SADC_SUPER_ADMIN_EMAIL) {
      const envPass = process.env.GADSA_SUPER_ADMIN_PASSWORD?.trim();
      if (envPass) {
        return verifyEnvSecret(password, envPass) ? user : null;
      }
    }

    if (!user.passwordHash) return null;
    return verifyPasswordHash(password, user.passwordHash) ? user : null;
  }

  public getUserByUid(uid: string): StoredUserRecord | null {
    return this.state.users.find((u) => u.uid === uid || u.id === uid) || null;
  }

  public sanitizeUser(u: StoredUserRecord) {
    const { passwordHash: _ignored, ...safe } = u;
    return safe;
  }

  public resetAndSeedWorkspace(): void {
    const existingSadc = this.state.users.find(
      (u) => u.email.toLowerCase() === SADC_SUPER_ADMIN_EMAIL
    );
    const preservedHash = existingSadc?.passwordHash ?? null;
    const preservedClaimedAt = this.state.sadcClaimedAt;

    this.state = buildSeedState();
    const newSadc = this.state.users.find(
      (u) => u.email.toLowerCase() === SADC_SUPER_ADMIN_EMAIL
    );
    if (newSadc && preservedHash) {
      newSadc.passwordHash = preservedHash;
    }
    this.state.sadcClaimedAt = preservedClaimedAt;
    this.persist();
  }

  public getPlatformOverview() {
    const activeSessions = this.state.sessions.filter((s) =>
      ['ACTIVE', 'PAUSED', 'PENDING_UNLOCK'].includes(String(s.status))
    );
    return {
      hosting: this.state.hosting,
      tenants: this.state.tenants,
      plans: this.state.subscriptionPlans,
      subscriptionPayments: this.state.subscriptionPayments,
      tickets: this.state.supportTickets,
      notifications: this.state.notifications,
      auditLogs: this.state.auditLogs.slice(0, 120),
      settings: this.state.platformSettings,
      allBranches: this.state.branches,
      allWorkstations: this.state.workstations,
      allActiveSessions: activeSessions,
    };
  }

  public getTenantWorkspace(tenantId: string, includeCustomers: boolean) {
    const tenant = this.state.tenants.find((t) => t.id === tenantId) || null;
    return {
      tenant,
      branches: this.state.branches.filter((b) => b.tenantId === tenantId),
      workstations: this.state.workstations
        .filter((w) => w.tenantId === tenantId)
        .sort((a, b) => Number(a.computerNumber) - Number(b.computerNumber)),
      packages: this.state.pricingPackages.filter((p) => p.tenantId === tenantId),
      customers: includeCustomers
        ? this.state.customers.filter((c) => c.tenantId === tenantId)
        : [],
      sessions: this.state.sessions.filter((s) => s.tenantId === tenantId),
      payments: this.state.payments.filter((p) => p.tenantId === tenantId),
      commands: this.state.commands.filter((c) => c.tenantId === tenantId),
      expenses: this.state.expenses.filter((e) => e.tenantId === tenantId),
      policies: this.state.policies.filter((p) => p.tenantId === tenantId),
      staff: this.state.users
        .filter((u) => u.tenantId === tenantId)
        .map((u) => this.sanitizeUser(u)),
      auditLogs: this.state.auditLogs.filter((a) => a.tenantId === tenantId),
      notifications: this.state.notifications.filter(
        (n) => n.tenantId === tenantId || n.tenantId === 'ALL'
      ),
      installCodes: this.listInstallCodes(tenantId),
    };
  }

  /**
   * Validates that a tenant is approved by Super Admin and holds an active subscription.
   */
  public assertTenantApprovedAndSubscribed(tenantId: string) {
    const tenant = this.state.tenants.find((t) => t.id === tenantId);
    if (!tenant) {
      throw new Error('Tenant business account not found.');
    }
    if (tenant.status !== 'ACTIVE') {
      throw new Error(
        `Tenant account is currently ${String(tenant.status)}. Super Admin approval is required before registering or operating workstations.`
      );
    }
    const subStatus = String(tenant.subscriptionStatus || '');
    if (!['ACTIVE', 'TRIAL', 'GRACE_PERIOD'].includes(subStatus)) {
      throw new Error(
        `Subscription is ${subStatus || 'INACTIVE'}. Renew your subscription to register or activate workstations.`
      );
    }
    return tenant;
  }

  public getTenantWorkstationQuota(tenantId: string) {
    const tenant = this.state.tenants.find((t) => t.id === tenantId);
    const limit = Number(tenant?.workstationLimit || 0);
    const activeCount = this.state.workstations.filter(
      (w) => w.tenantId === tenantId && w.active !== false && w.registrationStatus !== 'DEACTIVATED'
    ).length;
    return {
      limit,
      activeCount,
      remaining: Math.max(0, limit - activeCount),
    };
  }

  public listInstallCodes(tenantId: string): StoredInstallCode[] {
    const now = Date.now();
    let mutated = false;
    const codes = this.state.workstationInstallCodes
      .filter((c) => c.tenantId === tenantId)
      .map((c) => {
        if (c.status === 'ACTIVE' && Date.parse(c.expiresAt) <= now) {
          c.status = 'EXPIRED';
          mutated = true;
        } else if (c.status === 'ACTIVE' && c.usedCount >= c.maxUses) {
          c.status = 'EXHAUSTED';
          mutated = true;
        }
        return c;
      })
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

    if (mutated) {
      this.persist();
    }
    return codes;
  }

  public generateInstallCode(
    tenantId: string,
    input: {
      branchId: string;
      label: string;
      expiresInHours: number;
      maxUses: number;
    },
    actor: { uid: string; email: string; role: string }
  ): StoredInstallCode {
    this.assertTenantApprovedAndSubscribed(tenantId);

    const branch = this.state.branches.find(
      (b) => b.id === input.branchId && b.tenantId === tenantId
    );
    if (!branch) {
      throw new Error('Selected branch does not belong to this business tenant.');
    }

    const quota = this.getTenantWorkstationQuota(tenantId);
    if (quota.remaining <= 0) {
      throw new Error(
        `Subscription workstation allowance reached (${quota.activeCount}/${quota.limit} PCs). Deactivate an unused PC or upgrade your plan.`
      );
    }

    const boundedUses = Math.max(1, Math.min(input.maxUses, quota.remaining));
    const boundedHours = Math.max(1, Math.min(168, input.expiresInHours));
    const now = new Date();
    const expiresAt = new Date(now.getTime() + boundedHours * 3600 * 1000).toISOString();

    const seg1 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const seg2 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const seg3 = crypto.randomBytes(2).toString('hex').toUpperCase();
    const code = `GCT-${seg1}-${seg2}-${seg3}`;

    const record: StoredInstallCode = {
      id: makeId('icode'),
      tenantId,
      branchId: input.branchId,
      branchName: String(branch.name || input.branchId),
      code,
      label: input.label.trim() || `${String(branch.name || 'Branch')} Deployment`,
      maxUses: boundedUses,
      usedCount: 0,
      status: 'ACTIVE',
      expiresAt,
      createdByEmail: actor.email,
      createdAt: now.toISOString(),
    };

    this.state.workstationInstallCodes.unshift(record);
    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'INSTALL_CODE_GENERATED',
      resourceType: 'workstationInstallCodes',
      resourceId: record.id,
      severity: 'INFO',
      details: `Generated time-limited installation code for branch "${record.branchName}" (max ${boundedUses} PC(s), expires ${expiresAt}).`,
    });
    this.persist();
    return record;
  }

  public revokeInstallCode(
    tenantId: string,
    codeId: string,
    actor: { uid: string; email: string; role: string }
  ): void {
    const code = this.state.workstationInstallCodes.find(
      (c) => c.id === codeId && c.tenantId === tenantId
    );
    if (!code) {
      throw new Error('Installation code not found for this tenant.');
    }
    const nowIso = new Date().toISOString();
    code.status = 'REVOKED';
    code.revokedAt = nowIso;
    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'INSTALL_CODE_REVOKED',
      resourceType: 'workstationInstallCodes',
      resourceId: code.id,
      severity: 'WARNING',
      details: `Revoked installation code "${code.label}" (${code.usedCount}/${code.maxUses} used).`,
    });
    this.persist();
  }

  /**
   * Autonomous Windows 10/11 Agent enrollment via tenant-generated time-limited installation code.
   * Requires zero Super Admin intervention; strictly enforces tenant binding, code validity, and subscription allowance.
   */
  public redeemInstallCodeAndEnrollDevice(input: {
    installCode: string;
    computerName: string;
    computerNumber?: number;
    machineFingerprint?: string;
    osVersion?: string;
    agentVersion?: string;
  }) {
    const normalized = input.installCode.trim().toUpperCase();
    const codeRec = this.state.workstationInstallCodes.find(
      (c) => c.code.toUpperCase() === normalized
    );
    if (!codeRec) {
      throw new Error('Invalid installation code.');
    }
    if (codeRec.status === 'REVOKED') {
      throw new Error('This installation code has been revoked by the business owner.');
    }
    if (Date.parse(codeRec.expiresAt) <= Date.now()) {
      codeRec.status = 'EXPIRED';
      this.persist();
      throw new Error('This installation code has expired. Generate a new code in the Owner Portal.');
    }
    if (codeRec.usedCount >= codeRec.maxUses || codeRec.status === 'EXHAUSTED') {
      codeRec.status = 'EXHAUSTED';
      this.persist();
      throw new Error('This installation code has reached its maximum device usage limit.');
    }

    const tenant = this.assertTenantApprovedAndSubscribed(codeRec.tenantId);
    const quota = this.getTenantWorkstationQuota(codeRec.tenantId);
    if (quota.remaining <= 0) {
      throw new Error(
        `Tenant subscription device limit reached (${quota.activeCount}/${quota.limit} PCs).`
      );
    }

    const existingPcs = this.state.workstations.filter((w) => w.tenantId === codeRec.tenantId);
    const nextNumber =
      input.computerNumber && input.computerNumber > 0
        ? input.computerNumber
        : existingPcs.reduce((m, w) => Math.max(m, Number(w.computerNumber || 0)), 0) + 1;

    const cleanName = input.computerName.trim() || `PC-${String(nextNumber).padStart(2, '0')}`;
    const fpSuffix = (input.machineFingerprint || crypto.randomBytes(4).toString('hex'))
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 10);
    const deviceUid = `WIN-${codeRec.tenantId.slice(-4).toUpperCase()}-${String(nextNumber).padStart(2, '0')}-${fpSuffix}`;
    const nowIso = new Date().toISOString();
    const wsId = makeId('ws');

    const workstation = {
      id: wsId,
      tenantId: codeRec.tenantId,
      branchId: codeRec.branchId,
      computerNumber: nextNumber,
      name: cleanName,
      deviceUid,
      osVersion: input.osVersion?.trim() || 'Windows 11 Pro 23H2',
      agentVersion: input.agentVersion?.trim() || '1.4.2-win',
      online: true,
      lockState: 'LOCKED',
      remainingSeconds: 0,
      paymentStatus: 'NONE',
      internetDisabled: false,
      active: true,
      registrationStatus: 'ACTIVE',
      enrolledViaCodeId: codeRec.id,
      lastHeartbeatAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.state.workstations.push(workstation);
    codeRec.usedCount += 1;
    if (codeRec.usedCount >= codeRec.maxUses) {
      codeRec.status = 'EXHAUSTED';
    }

    this.appendAuditInternal({
      tenantId: codeRec.tenantId,
      actorUid: 'agent_installer',
      actorEmail: codeRec.createdByEmail,
      actorRole: 'BUSINESS_OWNER',
      action: 'WORKSTATION_AUTONOMOUSLY_ENROLLED',
      resourceType: 'workstations',
      resourceId: wsId,
      severity: 'INFO',
      details: `Windows agent enrolled ${cleanName} (#${nextNumber}, ${deviceUid}) into branch ${codeRec.branchName || codeRec.branchId} using code ${codeRec.label}.`,
    });
    this.persist();

    return {
      tenant,
      workstation,
      installCodeId: codeRec.id,
      quotaRemaining: Math.max(0, quota.remaining - 1),
    };
  }

  public updateWorkstation(
    tenantId: string,
    workstationId: string,
    updates: {
      name?: string;
      computerNumber?: number;
      branchId?: string;
      active?: boolean;
      hourlyRateOverride?: number | null;
    },
    actor: { uid: string; email: string; role: string }
  ) {
    const ws = this.state.workstations.find(
      (w) => w.id === workstationId && w.tenantId === tenantId
    );
    if (!ws) {
      throw new Error('Workstation not found for this business tenant.');
    }

    // If reactivating a deactivated PC, verify subscription allowance
    if (updates.active === true && (ws.active === false || ws.registrationStatus === 'DEACTIVATED')) {
      this.assertTenantApprovedAndSubscribed(tenantId);
      const quota = this.getTenantWorkstationQuota(tenantId);
      if (quota.remaining <= 0) {
        throw new Error(
          `Cannot activate workstation: subscription limit reached (${quota.activeCount}/${quota.limit} active PCs).`
        );
      }
    }

    if (updates.branchId) {
      const branch = this.state.branches.find(
        (b) => b.id === updates.branchId && b.tenantId === tenantId
      );
      if (!branch) throw new Error('Target branch does not belong to this tenant.');
      ws.branchId = updates.branchId;
    }

    if (typeof updates.name === 'string' && updates.name.trim()) {
      ws.name = updates.name.trim();
    }
    if (typeof updates.computerNumber === 'number' && updates.computerNumber > 0) {
      ws.computerNumber = updates.computerNumber;
    }
    if (typeof updates.hourlyRateOverride === 'number') {
      ws.hourlyRateOverride = updates.hourlyRateOverride;
    }
    if (typeof updates.active === 'boolean') {
      ws.active = updates.active;
      ws.registrationStatus = updates.active ? 'ACTIVE' : 'DEACTIVATED';
      ws.lockState = updates.active ? 'LOCKED' : 'SUSPENDED';
      if (!updates.active) {
        ws.remainingSeconds = 0;
      }
    }

    ws.updatedAt = new Date().toISOString();
    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action:
        typeof updates.active === 'boolean'
          ? updates.active
            ? 'WORKSTATION_ACTIVATED'
            : 'WORKSTATION_DEACTIVATED'
          : 'WORKSTATION_UPDATED',
      resourceType: 'workstations',
      resourceId: workstationId,
      severity: updates.active === false ? 'WARNING' : 'INFO',
      details: `Updated workstation ${String(ws.name)} (#${String(ws.computerNumber)}, active=${String(ws.active !== false)}).`,
    });
    this.persist();
    return ws;
  }

  public getTenantById(tenantId: string) {
    return this.state.tenants.find((t) => t.id === tenantId) || null;
  }

  private appendAuditInternal(entry: {
    tenantId: string;
    actorUid: string;
    actorEmail: string;
    actorRole: string;
    action: string;
    resourceType: string;
    resourceId?: string;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    details: string;
  }) {
    const id = makeId('aud');
    this.state.auditLogs.unshift({
      id,
      tenantId: entry.tenantId,
      actorUid: entry.actorUid,
      actorEmail: entry.actorEmail,
      actorRole: entry.actorRole,
      action: entry.action,
      resourceType: entry.resourceType,
      resourceId: entry.resourceId || id,
      severity: entry.severity,
      details: entry.details.slice(0, 490),
      timestamp: new Date().toISOString(),
    });
    if (this.state.auditLogs.length > 500) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 500);
    }
  }

  public recordAudit(entry: Parameters<TalkSasaPersistentStore['appendAuditInternal']>[0]) {
    this.appendAuditInternal(entry);
    this.persist();
  }

  public createSubscriptionPlan(
    plan: Record<string, unknown>,
    actor: { uid: string; email: string }
  ): string {
    const id = makeId('plan');
    const now = new Date().toISOString();
    this.state.subscriptionPlans.push({
      ...plan,
      id,
      createdAt: now,
      updatedAt: now,
    });
    this.appendAuditInternal({
      tenantId: 'gadsa-platform',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: 'SUPER_ADMIN',
      action: 'SUBSCRIPTION_PLAN_CREATED',
      resourceType: 'subscriptionPlans',
      resourceId: id,
      severity: 'INFO',
      details: `Created subscription plan ${String(plan.name || id)}.`,
    });
    this.persist();
    return id;
  }

  public registerTenant(
    input: Record<string, unknown>,
    actor: { uid: string; email: string }
  ): string {
    const id = makeId('ten');
    const now = new Date().toISOString();
    const businessName = String(input.businessName || 'New Cyber Cafe');
    const slug =
      businessName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 60) +
      '-' +
      id.slice(-4);

    const ownerEmail = String(input.ownerEmail || '').trim().toLowerCase();
    const ownerName = String(input.ownerName || 'Business Owner').trim();
    const rawOwnerPassword =
      typeof input.ownerPassword === 'string' && input.ownerPassword.trim().length >= 8
        ? input.ownerPassword.trim()
        : null;

    // Provision dedicated Business Owner user account so the owner can log in autonomously
    const ownerUserId = makeId('usr_owner');
    const cleanInput = { ...input };
    delete cleanInput.ownerPassword;

    this.state.tenants.unshift({
      ...cleanInput,
      id,
      slug,
      ownerUid: ownerUserId,
      subscriptionStatus: input.status === 'ACTIVE' ? 'ACTIVE' : 'TRIAL',
      welcomeMessage: `Welcome to ${businessName}. Contact the attendant with your PC number to start a session.`,
      createdAt: now,
      updatedAt: now,
    });

    const branchId = makeId('br');
    this.state.branches.push({
      id: branchId,
      tenantId: id,
      name: `${String(input.city || 'Main')} Flagship Branch`,
      code: 'MAIN-01',
      address: `${String(input.city || 'CBD')}, ${String(input.country || 'Kenya')}`,
      managerName: ownerName,
      workstationCapacity: Number(input.workstationLimit || 15),
      status: 'ACTIVE',
      createdAt: now,
    });

    if (ownerEmail) {
      this.state.users.push({
        id: ownerUserId,
        uid: ownerUserId,
        email: ownerEmail,
        displayName: ownerName,
        role: 'BUSINESS_OWNER',
        tenantId: id,
        branchId,
        status: input.status === 'ACTIVE' ? 'ACTIVE' : 'PENDING',
        permissions: { ...FULL_MANAGER_PERMISSIONS },
        passwordHash: rawOwnerPassword ? hashPassword(rawOwnerPassword) : null,
        createdAt: now,
        updatedAt: now,
      });
    }

    this.appendAuditInternal({
      tenantId: id,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: 'SUPER_ADMIN',
      action: 'TENANT_REGISTERED',
      resourceType: 'tenants',
      resourceId: id,
      severity: 'INFO',
      details: `Registered tenant "${businessName}" (${String(input.status || 'ACTIVE')}) with Business Owner account ${ownerEmail}.`,
    });
    this.persist();
    return id;
  }

  public updateTenant(
    tenantId: string,
    updates: Record<string, unknown>,
    auditAction: string,
    auditDetails: string,
    actor: { uid: string; email: string; role: string }
  ): void {
    const target = this.state.tenants.find((t) => t.id === tenantId);
    if (!target) throw new Error('Tenant not found.');
    Object.assign(target, updates, { updatedAt: new Date().toISOString() });
    // Sync Business Owner account status when Super Admin approves or suspends the tenant
    if (updates.status === 'ACTIVE' || updates.status === 'SUSPENDED') {
      for (const u of this.state.users) {
        if (u.tenantId === tenantId && u.role === 'BUSINESS_OWNER') {
          u.status = updates.status === 'ACTIVE' ? 'ACTIVE' : 'SUSPENDED';
          u.updatedAt = new Date().toISOString();
        }
      }
    }
    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: auditAction,
      resourceType: 'tenants',
      resourceId: tenantId,
      severity:
        updates.status === 'SUSPENDED' || updates.status === 'REJECTED' ? 'WARNING' : 'INFO',
      details: auditDetails,
    });
    this.persist();
  }

  public recordSubscriptionPayment(
    input: {
      tenantId: string;
      tenantName: string;
      amount: number;
      currency: string;
      method: string;
      reference: string;
    },
    actor: { uid: string; email: string }
  ): string {
    const id = makeId('subpay');
    const now = new Date().toISOString();
    this.state.subscriptionPayments.unshift({
      id,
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
    const tenant = this.state.tenants.find((t) => t.id === input.tenantId);
    if (tenant) {
      tenant.subscriptionStatus = 'ACTIVE';
      tenant.updatedAt = now;
    }
    this.appendAuditInternal({
      tenantId: input.tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: 'SUPER_ADMIN',
      action: 'SUBSCRIPTION_PAYMENT_RECORDED',
      resourceType: 'subscriptionPayments',
      resourceId: id,
      severity: 'INFO',
      details: `Recorded ${input.currency} ${input.amount} subscription payment (${input.method}) for ${input.tenantName}.`,
    });
    this.persist();
    return id;
  }

  public createSupportTicket(input: Record<string, unknown>): string {
    const id = makeId('tkt');
    const now = new Date().toISOString();
    this.state.supportTickets.unshift({
      ...input,
      id,
      tenantId: String(input.tenantId || 'gadsa-platform'),
      createdAt: now,
      updatedAt: now,
    });
    this.persist();
    return id;
  }

  public updateSupportTicket(
    ticketId: string,
    tenantId: string,
    updates: Record<string, unknown>,
    actor: { uid: string; email: string }
  ): void {
    const ticket = this.state.supportTickets.find((t) => t.id === ticketId);
    if (!ticket) throw new Error('Support ticket not found.');
    Object.assign(ticket, updates, { updatedAt: new Date().toISOString() });
    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: 'SUPER_ADMIN',
      action: 'SUPPORT_DIAGNOSTIC_UPDATED',
      resourceType: 'supportTickets',
      resourceId: ticketId,
      severity: updates.diagnosticScope && updates.diagnosticScope !== 'NONE' ? 'WARNING' : 'INFO',
      details: `Ticket ${ticketId} updated: scope=${String(updates.diagnosticScope ?? 'unchanged')}, status=${String(updates.status ?? 'unchanged')}.`,
    });
    this.persist();
  }

  public markNotificationRead(id: string): void {
    const notif = this.state.notifications.find((n) => n.id === id);
    if (notif) {
      notif.read = true;
      this.persist();
    }
  }

  public savePlatformSettings(
    settings: Partial<TalkSasaDataSchema['platformSettings']>,
    actor: { uid: string; email: string }
  ): void {
    this.state.platformSettings = {
      ...this.state.platformSettings,
      ...settings,
      id: 'global',
      updatedAt: new Date().toISOString(),
    };
    this.appendAuditInternal({
      tenantId: 'gadsa-platform',
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: 'SUPER_ADMIN',
      action: 'PLATFORM_SETTINGS_UPDATED',
      resourceType: 'platformSettings',
      resourceId: 'global',
      severity: 'WARNING',
      details: `Updated global platform settings.`,
    });
    this.persist();
  }

  public createBranch(tenantId: string, branch: Record<string, unknown>): string {
    const id = makeId('br');
    const now = new Date().toISOString();
    this.state.branches.push({ ...branch, id, tenantId, createdAt: now, updatedAt: now });
    this.persist();
    return id;
  }

  public createWorkstation(
    tenantId: string,
    ws: Record<string, unknown>,
    actor: { uid: string; email: string; role: string }
  ): string {
    this.assertTenantApprovedAndSubscribed(tenantId);
    const quota = this.getTenantWorkstationQuota(tenantId);
    if (quota.remaining <= 0) {
      throw new Error(
        `Subscription workstation allowance reached (${quota.activeCount}/${quota.limit} PCs). Deactivate a PC or upgrade your plan.`
      );
    }

    const id = makeId('ws');
    const now = new Date().toISOString();
    this.state.workstations.push({
      ...ws,
      id,
      tenantId,
      computerNumber: Number(ws.computerNumber || 1),
      active: true,
      registrationStatus: 'PENDING_AGENT',
      createdAt: now,
      updatedAt: now,
    });
    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'WORKSTATION_REGISTERED',
      resourceType: 'workstations',
      resourceId: id,
      severity: 'INFO',
      details: `Registered PC-${String(ws.computerNumber)} (${String(ws.name || id)}).`,
    });
    this.persist();
    return id;
  }

  public createPricingPackage(tenantId: string, pkg: Record<string, unknown>): string {
    const id = makeId('pkg');
    this.state.pricingPackages.push({
      ...pkg,
      id,
      tenantId,
      createdAt: new Date().toISOString(),
    });
    this.persist();
    return id;
  }

  public createCustomer(tenantId: string, cust: Record<string, unknown>): string {
    const id = makeId('cust');
    const now = new Date().toISOString();
    this.state.customers.push({ ...cust, id, tenantId, createdAt: now, updatedAt: now });
    this.persist();
    return id;
  }

  public topUpCustomerBalance(
    tenantId: string,
    customerId: string,
    amount: number,
    currency: string,
    method: string,
    reference: string,
    actor: { uid: string; email: string; displayName: string }
  ): void {
    const cust = this.state.customers.find((c) => c.id === customerId && c.tenantId === tenantId);
    if (!cust) throw new Error('Customer not found.');
    const now = new Date().toISOString();
    const prevBal = Number(cust.prepaidBalance || 0);
    cust.prepaidBalance = Number((prevBal + amount).toFixed(2));
    cust.updatedAt = now;

    this.state.payments.unshift({
      id: makeId('pay'),
      tenantId,
      scope: 'PREPAID_TOPUP',
      customerName: String(cust.fullName || 'Customer'),
      attendantUid: actor.uid,
      attendantName: actor.displayName || actor.email,
      amount,
      currency,
      method,
      reference,
      idempotencyKey: `topup-${customerId}-${Date.now()}`,
      status: 'COMPLETED',
      recordedAt: now,
    });
    this.persist();
  }

  public createStaffMember(
    tenantId: string,
    staff: {
      displayName: string;
      email: string;
      role: 'BRANCH_MANAGER' | 'ATTENDANT';
      branchId: string;
      password?: string;
      permissions?: Partial<StoredAttendantPermissions>;
    }
  ): string {
    const cleanEmail = staff.email.trim().toLowerCase();
    if (this.state.users.some((u) => u.email.toLowerCase() === cleanEmail)) {
      throw new Error(`An operator account with email ${cleanEmail} already exists.`);
    }

    const id = makeId('usr');
    const now = new Date().toISOString();
    const basePerms =
      staff.role === 'BRANCH_MANAGER' ? FULL_MANAGER_PERMISSIONS : DEFAULT_ATTENDANT_PERMISSIONS;

    this.state.users.push({
      id,
      uid: id,
      email: cleanEmail,
      displayName: staff.displayName.trim(),
      role: staff.role,
      tenantId,
      branchId: staff.branchId,
      status: 'ACTIVE',
      permissions: { ...basePerms, ...(staff.permissions ?? {}) },
      passwordHash: staff.password ? hashPassword(staff.password) : null,
      createdAt: now,
      updatedAt: now,
    });
    this.persist();
    return id;
  }

  public updateStaffMember(
    tenantId: string,
    staffId: string,
    updates: {
      role?: 'BRANCH_MANAGER' | 'ATTENDANT';
      branchId?: string;
      status?: 'ACTIVE' | 'SUSPENDED';
      permissions?: Partial<StoredAttendantPermissions>;
      password?: string;
    },
    actor: { uid: string; email: string; role: string }
  ) {
    const user = this.state.users.find(
      (u) => (u.id === staffId || u.uid === staffId) && u.tenantId === tenantId
    );
    if (!user) {
      throw new Error('Staff account not found for this business tenant.');
    }
    if (user.role === 'SUPER_ADMIN' || user.role === 'BUSINESS_OWNER') {
      throw new Error('Cannot modify owner or platform administrator via staff permissions route.');
    }

    if (updates.role) user.role = updates.role;
    if (updates.branchId) user.branchId = updates.branchId;
    if (updates.status) user.status = updates.status;
    if (updates.permissions) {
      user.permissions = {
        ...DEFAULT_ATTENDANT_PERMISSIONS,
        ...(user.permissions ?? {}),
        ...updates.permissions,
      };
    }
    if (updates.password && updates.password.trim().length >= 8) {
      user.passwordHash = hashPassword(updates.password.trim());
    }
    user.updatedAt = new Date().toISOString();

    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'STAFF_PERMISSIONS_UPDATED',
      resourceType: 'users',
      resourceId: user.id,
      severity: 'INFO',
      details: `Updated staff account ${user.email} (role=${user.role}, status=${user.status}).`,
    });
    this.persist();
    return this.sanitizeUser(user);
  }

  public createExpense(tenantId: string, expense: Record<string, unknown>): string {
    const id = makeId('exp');
    this.state.expenses.unshift({
      ...expense,
      id,
      tenantId,
      createdAt: new Date().toISOString(),
    });
    this.persist();
    return id;
  }

  public createPolicy(
    tenantId: string,
    rule: Record<string, unknown>,
    actorEmail: string
  ): string {
    const id = makeId('pol');
    this.state.policies.unshift({
      ...rule,
      id,
      tenantId,
      version: 1,
      deploymentStatus: 'DEPLOYED',
      updatedAt: new Date().toISOString(),
      updatedBy: actorEmail,
    });
    this.persist();
    return id;
  }

  public rollbackPolicy(
    tenantId: string,
    policyId: string,
    actor: { uid: string; email: string; role: string }
  ): void {
    const policy = this.state.policies.find((p) => p.id === policyId && p.tenantId === tenantId);
    if (!policy) throw new Error('Policy not found.');
    policy.enabled = !Boolean(policy.enabled);
    policy.deploymentStatus = 'ROLLED_BACK';
    policy.version = Number(policy.version || 1) + 1;
    policy.previousAction = String(policy.action || '');
    policy.updatedAt = new Date().toISOString();
    policy.updatedBy = actor.email;

    this.appendAuditInternal({
      tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'POLICY_ROLLED_BACK',
      resourceType: 'policies',
      resourceId: policyId,
      severity: 'WARNING',
      details: `Rolled back ${String(policy.policyType)} policy for "${String(policy.target)}".`,
    });
    this.persist();
  }

  public deletePolicy(tenantId: string, policyId: string): void {
    this.state.policies = this.state.policies.filter(
      (p) => !(p.id === policyId && p.tenantId === tenantId)
    );
    this.persist();
  }

  public persistAuthorizedSessionBundle(
    params: {
      tenantId: string;
      workstation: Record<string, unknown> & { id: string; branchId: string; name: string; deviceUid: string };
      customer?: (Record<string, unknown> & { id: string; fullName: string; prepaidBalance: number; totalSessions?: number }) | null;
      packageName: string;
      billingType: string;
      allocatedMinutes: number;
      graceMinutes: number;
      amountCharged: number;
      currency: string;
      paymentMethod: string;
      paymentReference: string;
      idempotencyKey: string;
      command: {
        commandId: string;
        status: string;
        nonce: string;
        signature: string;
        expiresAt: string;
      };
    },
    actor: { uid: string; email: string; displayName: string; role: string }
  ): { sessionId: string; paymentId: string } {
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresIso = new Date(now.getTime() + params.allocatedMinutes * 60 * 1000).toISOString();
    const sessionId = makeId('ses');
    const paymentId = makeId('pay');

    this.state.sessions.unshift({
      id: sessionId,
      tenantId: params.tenantId,
      branchId: params.workstation.branchId,
      workstationId: params.workstation.id,
      workstationName: params.workstation.name,
      deviceUid: params.workstation.deviceUid,
      customerId: params.customer?.id || '',
      customerName: params.customer?.fullName || 'Walk-in Customer',
      attendantUid: actor.uid,
      attendantName: actor.displayName || actor.email,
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

    this.state.payments.unshift({
      id: paymentId,
      tenantId: params.tenantId,
      branchId: params.workstation.branchId,
      scope: 'SESSION',
      sessionId,
      workstationId: params.workstation.id,
      attendantUid: actor.uid,
      attendantName: actor.displayName || actor.email,
      customerName: params.customer?.fullName || 'Walk-in Customer',
      amount: params.amountCharged,
      currency: params.currency,
      method: params.paymentMethod,
      reference: params.paymentReference,
      idempotencyKey: params.idempotencyKey,
      status: 'COMPLETED',
      recordedAt: nowIso,
    });

    const ws = this.state.workstations.find(
      (w) => w.id === params.workstation.id && w.tenantId === params.tenantId
    );
    if (ws) {
      ws.lockState = 'UNLOCKED';
      ws.activeSessionId = sessionId;
      ws.currentCustomerName = params.customer?.fullName || 'Walk-in Customer';
      ws.remainingSeconds = params.allocatedMinutes * 60;
      ws.paymentStatus =
        params.paymentMethod === 'COMPLIMENTARY'
          ? 'COMPLIMENTARY'
          : params.paymentMethod === 'PREPAID'
            ? 'PREPAID'
            : 'PAID';
      ws.updatedAt = nowIso;
    }

    this.state.commands.unshift({
      id: params.command.commandId,
      commandId: params.command.commandId,
      tenantId: params.tenantId,
      workstationId: params.workstation.id,
      workstationName: params.workstation.name,
      deviceUid: params.workstation.deviceUid,
      commandType: 'START_SESSION',
      status: params.command.status,
      requestedByUid: actor.uid,
      requestedByName: actor.displayName || actor.email,
      nonce: params.command.nonce,
      signature: params.command.signature,
      payloadSummary: `${params.allocatedMinutes}m / ${params.currency} ${params.amountCharged} (${params.paymentMethod})`,
      createdAt: nowIso,
      expiresAt: params.command.expiresAt,
    });

    if (params.customer) {
      const cust = this.state.customers.find(
        (c) => c.id === params.customer!.id && c.tenantId === params.tenantId
      );
      if (cust) {
        if (params.paymentMethod === 'PREPAID') {
          cust.prepaidBalance = Math.max(
            0,
            Number((Number(cust.prepaidBalance || 0) - params.amountCharged).toFixed(2))
          );
        }
        cust.totalSessions = Number(cust.totalSessions || 0) + 1;
        cust.updatedAt = nowIso;
      }
    }

    this.appendAuditInternal({
      tenantId: params.tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: 'SESSION_STARTED_AND_UNLOCKED',
      resourceType: 'sessions',
      resourceId: sessionId,
      severity: 'INFO',
      details: `Started ${params.allocatedMinutes}m session on ${params.workstation.name}. Paid ${params.currency} ${params.amountCharged} via ${params.paymentMethod}.`,
    });

    this.persist();
    return { sessionId, paymentId };
  }

  public persistCommandAndWorkstationMutation(
    params: {
      tenantId: string;
      workstation: Record<string, unknown> & { id: string; branchId: string; name: string; deviceUid: string; activeSessionId?: string; currentCustomerName?: string };
      command: {
        commandId: string;
        commandType: string;
        status: string;
        nonce: string;
        signature: string;
        expiresAt: string;
        payloadSummary: string;
      };
      workstationUpdates?: Record<string, unknown>;
      sessionUpdates?: { sessionId: string; updates: Record<string, unknown> };
      extraPayment?: {
        amount: number;
        currency: string;
        method: string;
        reference: string;
      };
    },
    actor: { uid: string; email: string; displayName: string; role: string }
  ): void {
    const nowIso = new Date().toISOString();

    this.state.commands.unshift({
      id: params.command.commandId,
      commandId: params.command.commandId,
      tenantId: params.tenantId,
      workstationId: params.workstation.id,
      workstationName: params.workstation.name,
      deviceUid: params.workstation.deviceUid,
      commandType: params.command.commandType,
      status: params.command.status,
      requestedByUid: actor.uid,
      requestedByName: actor.displayName || actor.email,
      nonce: params.command.nonce,
      signature: params.command.signature,
      payloadSummary: params.command.payloadSummary,
      createdAt: nowIso,
      expiresAt: params.command.expiresAt,
    });

    if (params.workstationUpdates) {
      const ws = this.state.workstations.find(
        (w) => w.id === params.workstation.id && w.tenantId === params.tenantId
      );
      if (ws) {
        Object.assign(ws, params.workstationUpdates, { updatedAt: nowIso });
      }
    }

    if (params.sessionUpdates) {
      const ses = this.state.sessions.find(
        (s) => s.id === params.sessionUpdates!.sessionId && s.tenantId === params.tenantId
      );
      if (ses) {
        Object.assign(ses, params.sessionUpdates.updates, { updatedAt: nowIso });
      }
    }

    if (params.extraPayment && params.extraPayment.amount > 0) {
      this.state.payments.unshift({
        id: makeId('pay'),
        tenantId: params.tenantId,
        branchId: params.workstation.branchId,
        scope: 'SESSION',
        sessionId: params.sessionUpdates?.sessionId || params.workstation.activeSessionId || '',
        workstationId: params.workstation.id,
        attendantUid: actor.uid,
        attendantName: actor.displayName || actor.email,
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

    this.appendAuditInternal({
      tenantId: params.tenantId,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: `COMMAND_${params.command.commandType}`,
      resourceType: 'workstations',
      resourceId: params.workstation.id,
      severity: ['SUSPEND', 'SHUTDOWN', 'RESTART'].includes(params.command.commandType)
        ? 'WARNING'
        : 'INFO',
      details: `${params.command.commandType} dispatched to ${params.workstation.name} (${params.command.payloadSummary}).`,
    });
    this.persist();
  }
}

export const talksasaStore = new TalkSasaPersistentStore();
