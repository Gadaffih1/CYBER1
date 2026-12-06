import type { Express, Response } from 'express';
import { z } from 'zod';
import { requireOperatorAuth, type OperatorRequest } from '../security/authMiddleware.ts';
import { cryptoService } from '../security/cryptoService.ts';
import { issueTalkSasaToken, revokeTalkSasaToken } from '../security/talksasaAuth.ts';
import {
  DEFAULT_ATTENDANT_PERMISSIONS,
  talksasaStore,
} from '../storage/talksasaStore.ts';

function requireSuperAdmin(req: OperatorRequest, res: Response): boolean {
  if (req.operator?.role !== 'SUPER_ADMIN') {
    res.status(403).json({ error: 'Forbidden: Gadsa Systems Super Admin access required.' });
    return false;
  }
  return true;
}

function requireTenantAccess(req: OperatorRequest, res: Response, tenantId: string): boolean {
  if (!req.operator) {
    res.status(401).json({ error: 'Authentication required.' });
    return false;
  }
  if (req.operator.role === 'SUPER_ADMIN' || req.operator.tenantId === tenantId) {
    return true;
  }
  talksasaStore.recordAudit({
    tenantId,
    actorUid: req.operator.uid,
    actorEmail: req.operator.email,
    actorRole: req.operator.role,
    action: 'CROSS_TENANT_ACCESS_BLOCKED',
    resourceType: 'tenant',
    resourceId: tenantId,
    severity: 'CRITICAL',
    details: `Blocked cross-tenant API request from tenant "${req.operator.tenantId}" to "${tenantId}".`,
  });
  res.status(403).json({ error: 'Forbidden: cross-tenant data access denied.' });
  return false;
}

/**
 * Enforces that ordinary tenant management (install codes, workstations, staff permissions,
 * policies, pricing, branches) is executed autonomously by the tenant's Business Owner or
 * Branch Manager—never by another tenant, never by an Attendant, and never requiring Super Admin.
 */
function requireTenantOwnerOrManager(
  req: OperatorRequest,
  res: Response,
  tenantId: string
): boolean {
  if (!requireTenantAccess(req, res, tenantId)) return false;
  const role = req.operator!.role;
  if (role === 'ATTENDANT') {
    res.status(403).json({
      error: 'Forbidden: Business Owner or Branch Manager authorisation required for this action.',
    });
    return false;
  }
  if (role === 'SUPER_ADMIN') {
    const tenant = talksasaStore.getTenantById(tenantId);
    if (tenant?.ownerUid !== req.operator!.uid && req.operator!.tenantId !== tenantId) {
      res.status(403).json({
        error:
          'Super Admin handles SaaS approvals, subscriptions, and platform governance only. Tenant owners manage workstations and staff autonomously.',
      });
      return false;
    }
  }
  return true;
}

const credentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(160),
});

const attendantPermissionsSchema = z
  .object({
    canStartSession: z.boolean().optional(),
    canExtendSession: z.boolean().optional(),
    canPauseResume: z.boolean().optional(),
    canEndSession: z.boolean().optional(),
    canLockUnlock: z.boolean().optional(),
    canManageCustomers: z.boolean().optional(),
    canRestartPc: z.boolean().optional(),
  })
  .optional();

function buildWindowsInstallerPowerShellScript(params: {
  serverUrl: string;
  businessName: string;
  branchName?: string;
  installCode?: string;
}): string {
  const safeServer = params.serverUrl.replace(/"/g, '');
  const safeBiz = params.businessName.replace(/"/g, '');
  const codeLine = params.installCode
    ? `$InstallCode = "${params.installCode.replace(/"/g, '')}"`
    : `$InstallCode = Read-Host "Enter your Business Owner Installation Code (GCT-XXXX-XXXX-XXXX)"`;

  return `<#
.SYNOPSIS
  GADSA Cyber Timer — Autonomous Windows 10/11 Workstation Agent Installer
  Business: ${safeBiz}${params.branchName ? ` (${params.branchName})` : ''}
.DESCRIPTION
  Enrolls this Windows 10/11 computer directly into your subscribed GADSA Cyber Timer
  business workspace using your time-limited Installation Code, writes SYSTEM-protected
  enrollment credentials to C:\\ProgramData\\GadsaCyberTimer\\enrollment.json, and installs
  the native GADSA.CyberTimer.AgentService Windows Service without Super Admin involvement.
#>
[CmdletBinding()]
param(
  [string]$ServerUrl = "${safeServer}",
  [string]$ComputerName = $env:COMPUTERNAME,
  [int]$ComputerNumber = 0,
  [string]$InstallerExePath = ".\\GADSA.CyberTimer.Installer.exe"
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

# Verify Administrator privileges
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Run this script from an Elevated PowerShell (Run as Administrator)."
  exit 1
}

${codeLine}

if ([string]::IsNullOrWhiteSpace($InstallCode)) {
  Write-Error "An active time-limited Installation Code is required."
  exit 1
}

# Collect hardware fingerprint & OS build (no personal data collected)
$cs = Get-CimInstance Win32_ComputerSystemProduct
$os = Get-CimInstance Win32_OperatingSystem
$fingerprint = ($cs.UUID -replace '[^A-Za-z0-9]', '')
$osVersion = "$($os.Caption) ($($os.Version))"

Write-Host "Enrolling $ComputerName with GADSA Cyber Timer Central Server..." -ForegroundColor Cyan

$body = @{
  installCode        = $InstallCode.Trim()
  computerName       = $ComputerName
  machineFingerprint = $fingerprint
  osVersion          = $osVersion
  agentVersion       = "1.4.2-win"
}
if ($ComputerNumber -gt 0) {
  $body.computerNumber = $ComputerNumber
}

$enrollEndpoint = "$($ServerUrl.TrimEnd('/'))/api/v1/agent/enroll"
$response = Invoke-RestMethod -Uri $enrollEndpoint -Method Post -ContentType "application/json" -Body ($body | ConvertTo-Json -Depth 4)

if (-not $response.enrolled) {
  Write-Error "Autonomous enrollment failed."
  exit 1
}

$dataDir = "C:\\ProgramData\\GadsaCyberTimer"
New-Item -ItemType Directory -Path $dataDir -Force | Out-Null
$enrollFile = Join-Path $dataDir "enrollment.json"
$response.enrollmentConfig | ConvertTo-Json -Depth 6 | Set-Content -Path $enrollFile -Encoding UTF8

# Restrict enrollment.json ACLs to SYSTEM and Administrators only
icacls $enrollFile /inheritance:r /grant:r "SYSTEM:(F)" "Administrators:(F)" | Out-Null

Write-Host "Workstation enrolled successfully!" -ForegroundColor Green
Write-Host "  Workstation : $($response.workstation.name) (#$($response.workstation.computerNumber))"
Write-Host "  Device UID  : $($response.workstation.deviceUid)"
Write-Host "  Branch ID   : $($response.workstation.branchId)"
Write-Host "  Quota Left  : $($response.quotaRemaining) PC(s)"

if (Test-Path $InstallerExePath) {
  Write-Host "Running native GADSA.CyberTimer.Installer.exe..." -ForegroundColor Cyan
  & $InstallerExePath --enrollment-file $enrollFile
} else {
  Write-Host "Enrollment file saved to $enrollFile." -ForegroundColor Yellow
  Write-Host "Run GADSA.CyberTimer.Installer.exe --enrollment-file \`"$enrollFile\`" to register the Windows Service."
}
`;
}

export function registerTalkSasaRoutes(app: Express): void {
  // ===========================================================================
  // AUTHENTICATION & FIRST-RUN SADC CLAIM
  // ===========================================================================
  app.get('/api/v1/auth/status', (_req, res) => {
    res.json(talksasaStore.getAuthStatus());
  });

  app.post('/api/v1/auth/sadc/claim', (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide a valid Super Admin email and a password of at least 8 characters.',
      });
      return;
    }

    try {
      const user = talksasaStore.claimSadcSuperAdmin(parsed.data.email, parsed.data.password);
      const { token } = issueTalkSasaToken({
        uid: user.uid,
        email: user.email,
        displayName: user.displayName,
        role: user.role,
        tenantId: user.tenantId,
        branchId: user.branchId,
      });
      res.status(201).json({
        token,
        user: talksasaStore.sanitizeUser(user),
        hosting: talksasaStore.getAuthStatus(),
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Unable to claim Super Admin account.',
      });
    }
  });

  app.post('/api/v1/auth/login', (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Enter a valid email and password.' });
      return;
    }

    const user = talksasaStore.authenticateCredentials(parsed.data.email, parsed.data.password);
    if (!user) {
      res.status(401).json({
        error: 'Invalid email or password.',
      });
      return;
    }

    const { token } = issueTalkSasaToken({
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      tenantId: user.tenantId,
      branchId: user.branchId,
    });

    talksasaStore.recordAudit({
      tenantId: user.tenantId || 'gadsa-platform',
      actorUid: user.uid,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'OPERATOR_SIGN_IN',
      resourceType: 'auth',
      resourceId: user.uid,
      severity: 'INFO',
      details: `Authenticated ${user.email} (${user.role}).`,
    });

    res.json({
      token,
      user: talksasaStore.sanitizeUser(user),
      hosting: talksasaStore.getAuthStatus(),
    });
  });

  app.post('/api/v1/auth/logout', requireOperatorAuth, (req: OperatorRequest, res) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) {
      revokeTalkSasaToken(token);
    }
    res.json({ signedOut: true });
  });

  app.get('/api/v1/auth/me', requireOperatorAuth, (req: OperatorRequest, res) => {
    const op = req.operator!;
    const stored = talksasaStore.getUserByUid(op.uid);
    res.json({
      user: stored
        ? talksasaStore.sanitizeUser(stored)
        : {
            id: op.uid,
            uid: op.uid,
            email: op.email,
            displayName: op.name || op.email,
            role: op.role,
            tenantId: op.tenantId,
            branchId: op.branchId,
            status: 'ACTIVE',
          },
      hosting: talksasaStore.getAuthStatus(),
    });
  });

  // ===========================================================================
  // PUBLIC AUTONOMOUS WINDOWS 10/11 AGENT ENROLLMENT (INSTALL CODE AUTH)
  // ===========================================================================
  app.post('/api/v1/agent/enroll', (req, res) => {
    const schema = z.object({
      installCode: z.string().min(8).max(64),
      computerName: z.string().min(1).max(80),
      computerNumber: z.number().int().min(1).max(9999).optional(),
      machineFingerprint: z.string().max(200).optional(),
      osVersion: z.string().max(120).optional(),
      agentVersion: z.string().max(40).optional(),
    });

    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Provide a valid installation code and computer name.',
        issues: parsed.error.issues,
      });
      return;
    }

    try {
      const enrolled = talksasaStore.redeemInstallCodeAndEnrollDevice(parsed.data);
      const secret = cryptoService.getOrProvisionDeviceSecret(
        enrolled.tenant.id,
        enrolled.workstation.deviceUid
      );

      const forwardedProto = req.headers['x-forwarded-proto'];
      const proto = typeof forwardedProto === 'string' ? forwardedProto.split(',')[0] : req.protocol;
      const host = req.get('host') || 'localhost:3000';
      const baseUrl = process.env.APP_URL || `${proto}://${host}`;
      const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws/agent';

      res.status(201).json({
        enrolled: true,
        tenantId: enrolled.tenant.id,
        branchId: enrolled.workstation.branchId,
        workstation: enrolled.workstation,
        quotaRemaining: enrolled.quotaRemaining,
        enrollmentConfig: {
          TenantId: enrolled.tenant.id,
          BranchId: enrolled.workstation.branchId,
          WorkstationId: enrolled.workstation.id,
          DeviceUid: enrolled.workstation.deviceUid,
          ComputerNumber: enrolled.workstation.computerNumber,
          BusinessName: String(enrolled.tenant.businessName || 'Cyber Cafe'),
          CloudApiBaseUrl: baseUrl,
          CloudWebSocketUrl: wsUrl,
          DeviceHmacSecret: secret,
          HeartbeatIntervalSeconds: 15,
          OfflineGraceLockEnabled: true,
          EnforceManagedCustomerAccount: true,
        },
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Autonomous workstation enrollment denied.',
      });
    }
  });

  // ===========================================================================
  // PLATFORM (SUPER ADMIN) SAAS GOVERNANCE ENDPOINTS
  // ===========================================================================
  app.get('/api/v1/talksasa/platform/overview', requireOperatorAuth, (req: OperatorRequest, res) => {
    if (!requireSuperAdmin(req, res)) return;
    res.json(talksasaStore.getPlatformOverview());
  });

  app.post('/api/v1/talksasa/platform/initialize', requireOperatorAuth, (req: OperatorRequest, res) => {
    if (!requireSuperAdmin(req, res)) return;
    talksasaStore.resetAndSeedWorkspace();
    res.json({ initialized: true });
  });

  app.post('/api/v1/talksasa/platform/plans', requireOperatorAuth, (req: OperatorRequest, res) => {
    if (!requireSuperAdmin(req, res)) return;
    const schema = z.object({
      name: z.string().min(1).max(80),
      code: z.string().min(1).max(40),
      billingCycle: z.enum(['MONTHLY', 'ANNUAL']),
      price: z.number().min(0),
      currency: z.string().min(1).max(8),
      workstationLimit: z.number().int().min(1),
      branchLimit: z.number().int().min(1),
      userLimit: z.number().int().min(1),
      gracePeriodDays: z.number().int().min(0),
      reportingTier: z.enum(['BASIC', 'ADVANCED', 'ENTERPRISE']).optional(),
      deviceControlEnabled: z.boolean().optional(),
      active: z.boolean(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid subscription plan payload' });
      return;
    }
    const id = talksasaStore.createSubscriptionPlan(parsed.data, {
      uid: req.operator!.uid,
      email: req.operator!.email,
    });
    res.status(201).json({ id });
  });

  app.post('/api/v1/talksasa/platform/tenants', requireOperatorAuth, (req: OperatorRequest, res) => {
    if (!requireSuperAdmin(req, res)) return;
    const schema = z.object({
      businessName: z.string().min(1).max(140),
      ownerName: z.string().min(1).max(120),
      ownerEmail: z.string().email().max(200),
      ownerPassword: z.string().min(8).max(120).optional(),
      phone: z.string().max(40).optional(),
      city: z.string().max(80).optional(),
      country: z.string().max(80).optional(),
      currency: z.string().max(8).optional(),
      planId: z.string().max(128).optional(),
      planName: z.string().max(80).optional(),
      workstationLimit: z.number().int().min(1),
      branchLimit: z.number().int().min(1),
      userLimit: z.number().int().min(1).optional(),
      monthlyFee: z.number().min(0).optional(),
      gracePeriodDays: z.number().int().min(0).optional(),
      status: z.enum(['PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'REJECTED']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid business tenant payload' });
      return;
    }
    const id = talksasaStore.registerTenant(parsed.data, {
      uid: req.operator!.uid,
      email: req.operator!.email,
    });
    res.status(201).json({ id });
  });

  app.patch('/api/v1/talksasa/tenants/:tenantId', requireOperatorAuth, (req: OperatorRequest, res) => {
    const tenantId = req.params.tenantId;
    if (!requireTenantAccess(req, res, tenantId)) return;
    if (req.operator!.role === 'ATTENDANT') {
      res.status(403).json({ error: 'Forbidden: Attendants cannot modify business settings.' });
      return;
    }
    const schema = z.object({
      updates: z.record(z.string(), z.unknown()),
      auditAction: z.string().min(1).max(80),
      auditDetails: z.string().min(1).max(490),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tenant update payload' });
      return;
    }

    // Prevent non-Super Admins from self-escalating approval status or subscription limits
    if (req.operator!.role !== 'SUPER_ADMIN') {
      const restrictedKeys = [
        'status',
        'subscriptionStatus',
        'workstationLimit',
        'branchLimit',
        'userLimit',
        'planId',
        'planName',
      ];
      for (const key of restrictedKeys) {
        if (key in parsed.data.updates) {
          res.status(403).json({
            error: `Forbidden: "${key}" can only be modified by SaaS subscription governance.`,
          });
          return;
        }
      }
    }

    try {
      talksasaStore.updateTenant(
        tenantId,
        parsed.data.updates,
        parsed.data.auditAction,
        parsed.data.auditDetails,
        {
          uid: req.operator!.uid,
          email: req.operator!.email,
          role: req.operator!.role,
        }
      );
      res.json({ updated: true });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Tenant not found' });
    }
  });

  app.post(
    '/api/v1/talksasa/platform/subscription-payments',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      if (!requireSuperAdmin(req, res)) return;
      const schema = z.object({
        tenantId: z.string().min(1),
        tenantName: z.string().min(1),
        amount: z.number().min(0),
        currency: z.string().min(1).max(8),
        method: z.string().min(1).max(32),
        reference: z.string().max(100),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid subscription payment payload' });
        return;
      }
      const id = talksasaStore.recordSubscriptionPayment(parsed.data, {
        uid: req.operator!.uid,
        email: req.operator!.email,
      });
      res.status(201).json({ id });
    }
  );

  app.post('/api/v1/talksasa/platform/support-tickets', requireOperatorAuth, (req: OperatorRequest, res) => {
    const schema = z.object({
      tenantId: z.string().min(1),
      tenantName: z.string().min(1),
      subject: z.string().min(1).max(200),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']),
      status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']),
      diagnosticScope: z.enum(['NONE', 'AGENT_TELEMETRY_ONLY', 'COMMAND_QUEUE_ONLY']).optional(),
      diagnosticJustification: z.string().max(300).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid support ticket payload' });
      return;
    }
    if (req.operator!.role !== 'SUPER_ADMIN' && parsed.data.tenantId !== req.operator!.tenantId) {
      res.status(403).json({ error: 'Forbidden: cannot create tickets for another tenant.' });
      return;
    }
    const id = talksasaStore.createSupportTicket(parsed.data);
    res.status(201).json({ id });
  });

  app.patch(
    '/api/v1/talksasa/platform/support-tickets/:ticketId',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      if (!requireSuperAdmin(req, res)) return;
      const schema = z.object({
        tenantId: z.string().min(1),
        updates: z.record(z.string(), z.unknown()),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid ticket update payload' });
        return;
      }
      try {
        talksasaStore.updateSupportTicket(
          req.params.ticketId,
          parsed.data.tenantId,
          parsed.data.updates,
          { uid: req.operator!.uid, email: req.operator!.email }
        );
        res.json({ updated: true });
      } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : 'Ticket not found' });
      }
    }
  );

  app.patch('/api/v1/talksasa/notifications/:id/read', requireOperatorAuth, (req, res) => {
    talksasaStore.markNotificationRead(req.params.id);
    res.json({ read: true });
  });

  app.put('/api/v1/talksasa/platform/settings', requireOperatorAuth, (req: OperatorRequest, res) => {
    if (!requireSuperAdmin(req, res)) return;
    const schema = z.object({
      platformName: z.string().min(1).max(120),
      supportEmail: z.string().max(200).optional(),
      defaultGracePeriodDays: z.number().int().min(0),
      commandExpirySeconds: z.number().int().min(10),
      replayWindowSeconds: z.number().int().min(30),
      minAgentVersion: z.string().min(1).max(40),
      requireEmailVerification: z.boolean().optional(),
      enforceStrictPrivacyBoundary: z.boolean().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid platform settings payload' });
      return;
    }
    talksasaStore.savePlatformSettings(parsed.data, {
      uid: req.operator!.uid,
      email: req.operator!.email,
    });
    res.json({ saved: true });
  });

  app.post('/api/v1/talksasa/audit-logs', requireOperatorAuth, (req: OperatorRequest, res) => {
    const schema = z.object({
      tenantId: z.string().min(1),
      actorRole: z.string().min(1),
      action: z.string().min(1).max(80),
      resourceType: z.string().min(1).max(64),
      resourceId: z.string().max(128).optional(),
      severity: z.enum(['INFO', 'WARNING', 'CRITICAL']),
      details: z.string().min(1).max(490),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid audit log payload' });
      return;
    }
    if (req.operator!.role !== 'SUPER_ADMIN' && parsed.data.tenantId !== req.operator!.tenantId) {
      res.status(403).json({ error: 'Forbidden: cross-tenant audit log write denied.' });
      return;
    }
    talksasaStore.recordAudit({
      ...parsed.data,
      actorUid: req.operator!.uid,
      actorEmail: req.operator!.email,
    });
    res.status(201).json({ recorded: true });
  });

  // ===========================================================================
  // TENANT-ISOLATED AUTONOMOUS WORKSPACE & OPERATIONS
  // ===========================================================================
  app.get(
    '/api/v1/talksasa/tenants/:tenantId/workspace',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;

      const tenant = talksasaStore.getTenantById(tenantId);
      const requestedCustomers = req.query.includeCustomers !== 'false';
      const canViewCustomers =
        requestedCustomers &&
        (req.operator!.role !== 'SUPER_ADMIN' ||
          tenant?.ownerUid === req.operator!.uid ||
          req.operator!.tenantId === tenantId);

      res.json(talksasaStore.getTenantWorkspace(tenantId, canViewCustomers));
    }
  );

  // Autonomous Workstation Installation Codes (Owner / Manager only)
  app.get(
    '/api/v1/talksasa/tenants/:tenantId/install-codes',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      res.json({
        codes: talksasaStore.listInstallCodes(tenantId),
        quota: talksasaStore.getTenantWorkstationQuota(tenantId),
      });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/install-codes',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;

      const schema = z.object({
        branchId: z.string().min(1).max(128),
        label: z.string().min(1).max(120),
        expiresInHours: z.number().int().min(1).max(168),
        maxUses: z.number().int().min(1).max(200),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid installation code request.', issues: parsed.error.issues });
        return;
      }

      try {
        const code = talksasaStore.generateInstallCode(tenantId, parsed.data, {
          uid: req.operator!.uid,
          email: req.operator!.email,
          role: req.operator!.role,
        });
        res.status(201).json({
          code,
          quota: talksasaStore.getTenantWorkstationQuota(tenantId),
        });
      } catch (err) {
        res.status(403).json({
          error: err instanceof Error ? err.message : 'Unable to generate installation code.',
        });
      }
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/install-codes/:codeId/revoke',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;

      try {
        talksasaStore.revokeInstallCode(tenantId, req.params.codeId, {
          uid: req.operator!.uid,
          email: req.operator!.email,
          role: req.operator!.role,
        });
        res.json({ revoked: true });
      } catch (err) {
        res.status(404).json({
          error: err instanceof Error ? err.message : 'Installation code not found.',
        });
      }
    }
  );

  app.get(
    '/api/v1/talksasa/tenants/:tenantId/installer-script',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;

      try {
        const tenant = talksasaStore.assertTenantApprovedAndSubscribed(tenantId);
        const codeParam =
          typeof req.query.code === 'string' && req.query.code.trim()
            ? req.query.code.trim().toUpperCase()
            : undefined;
        const branchName =
          typeof req.query.branchName === 'string' ? req.query.branchName.trim() : undefined;

        const forwardedProto = req.headers['x-forwarded-proto'];
        const proto = typeof forwardedProto === 'string' ? forwardedProto.split(',')[0] : req.protocol;
        const host = req.get('host') || 'localhost:3000';
        const serverUrl = process.env.APP_URL || `${proto}://${host}`;

        const content = buildWindowsInstallerPowerShellScript({
          serverUrl,
          businessName: String(tenant.businessName || 'Cyber Cafe'),
          branchName,
          installCode: codeParam,
        });

        res.json({
          filename: `Install-GadsaCyberTimer-${String(tenant.slug || tenant.id)}.ps1`,
          serverUrl,
          content,
        });
      } catch (err) {
        res.status(403).json({
          error: err instanceof Error ? err.message : 'Unable to prepare Windows installer script.',
        });
      }
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/branches',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      const id = talksasaStore.createBranch(tenantId, req.body ?? {});
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/workstations',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      try {
        const id = talksasaStore.createWorkstation(tenantId, req.body ?? {}, {
          uid: req.operator!.uid,
          email: req.operator!.email,
          role: req.operator!.role,
        });
        res.status(201).json({ id });
      } catch (err) {
        res.status(403).json({
          error: err instanceof Error ? err.message : 'Unable to register workstation.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/talksasa/tenants/:tenantId/workstations/:workstationId',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;

      const schema = z.object({
        name: z.string().min(1).max(80).optional(),
        computerNumber: z.number().int().min(1).max(9999).optional(),
        branchId: z.string().min(1).max(128).optional(),
        active: z.boolean().optional(),
        hourlyRateOverride: z.number().min(0).nullable().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid workstation update payload.' });
        return;
      }

      try {
        const workstation = talksasaStore.updateWorkstation(
          tenantId,
          req.params.workstationId,
          parsed.data,
          {
            uid: req.operator!.uid,
            email: req.operator!.email,
            role: req.operator!.role,
          }
        );
        res.json({ workstation });
      } catch (err) {
        res.status(403).json({
          error: err instanceof Error ? err.message : 'Unable to update workstation.',
        });
      }
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/packages',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      const id = talksasaStore.createPricingPackage(tenantId, req.body ?? {});
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/customers',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      if (req.operator!.role === 'ATTENDANT') {
        const user = talksasaStore.getUserByUid(req.operator!.uid);
        const perms = user?.permissions ?? DEFAULT_ATTENDANT_PERMISSIONS;
        if (!perms.canManageCustomers) {
          res.status(403).json({
            error: 'Permission denied: your attendant account does not allow customer registration.',
          });
          return;
        }
      }
      const id = talksasaStore.createCustomer(tenantId, req.body ?? {});
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/customers/:customerId/topup',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      if (req.operator!.role === 'ATTENDANT') {
        const user = talksasaStore.getUserByUid(req.operator!.uid);
        const perms = user?.permissions ?? DEFAULT_ATTENDANT_PERMISSIONS;
        if (!perms.canManageCustomers) {
          res.status(403).json({
            error: 'Permission denied: your attendant account does not allow customer balance top-ups.',
          });
          return;
        }
      }
      const schema = z.object({
        amount: z.number().positive(),
        currency: z.string().min(1).max(8),
        method: z.string().min(1).max(32),
        reference: z.string().max(100),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid top-up payload' });
        return;
      }
      try {
        talksasaStore.topUpCustomerBalance(
          tenantId,
          req.params.customerId,
          parsed.data.amount,
          parsed.data.currency,
          parsed.data.method,
          parsed.data.reference,
          {
            uid: req.operator!.uid,
            email: req.operator!.email,
            displayName: req.operator!.name || req.operator!.email,
          }
        );
        res.json({ toppedUp: true });
      } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : 'Customer not found' });
      }
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/staff',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      const schema = z.object({
        displayName: z.string().min(1).max(120),
        email: z.string().email().max(200),
        role: z.enum(['BRANCH_MANAGER', 'ATTENDANT']),
        branchId: z.string().min(1),
        password: z.string().min(8).max(120).optional(),
        permissions: attendantPermissionsSchema,
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff member payload' });
        return;
      }
      try {
        const id = talksasaStore.createStaffMember(tenantId, parsed.data);
        res.status(201).json({ id });
      } catch (err) {
        res.status(409).json({
          error: err instanceof Error ? err.message : 'Unable to create staff account.',
        });
      }
    }
  );

  app.patch(
    '/api/v1/talksasa/tenants/:tenantId/staff/:staffId',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      const schema = z.object({
        role: z.enum(['BRANCH_MANAGER', 'ATTENDANT']).optional(),
        branchId: z.string().min(1).optional(),
        status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
        permissions: attendantPermissionsSchema,
        password: z.string().min(8).max(120).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff update payload' });
        return;
      }
      try {
        const staff = talksasaStore.updateStaffMember(
          tenantId,
          req.params.staffId,
          parsed.data,
          {
            uid: req.operator!.uid,
            email: req.operator!.email,
            role: req.operator!.role,
          }
        );
        res.json({ staff });
      } catch (err) {
        res.status(403).json({
          error: err instanceof Error ? err.message : 'Unable to update staff account.',
        });
      }
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/expenses',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      const id = talksasaStore.createExpense(tenantId, req.body ?? {});
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/policies',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      const id = talksasaStore.createPolicy(tenantId, req.body ?? {}, req.operator!.email);
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/policies/:policyId/rollback',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      try {
        talksasaStore.rollbackPolicy(tenantId, req.params.policyId, {
          uid: req.operator!.uid,
          email: req.operator!.email,
          role: req.operator!.role,
        });
        res.json({ rolledBack: true });
      } catch (err) {
        res.status(404).json({ error: err instanceof Error ? err.message : 'Policy not found' });
      }
    }
  );

  app.delete(
    '/api/v1/talksasa/tenants/:tenantId/policies/:policyId',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantOwnerOrManager(req, res, tenantId)) return;
      talksasaStore.deletePolicy(tenantId, req.params.policyId);
      res.json({ deleted: true });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/sessions/bundle',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      if (req.operator!.role === 'SUPER_ADMIN') {
        res.status(403).json({
          error: 'Super Admin cannot start customer sessions. Tenant owners and attendants operate sessions autonomously.',
        });
        return;
      }
      const result = talksasaStore.persistAuthorizedSessionBundle(
        { ...req.body, tenantId },
        {
          uid: req.operator!.uid,
          email: req.operator!.email,
          displayName: req.operator!.name || req.operator!.email,
          role: req.operator!.role,
        }
      );
      res.status(201).json(result);
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/commands/persist',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      if (req.operator!.role === 'SUPER_ADMIN') {
        res.status(403).json({
          error: 'Super Admin cannot issue workstation commands. Tenant owners and attendants operate computers autonomously.',
        });
        return;
      }
      talksasaStore.persistCommandAndWorkstationMutation(
        { ...req.body, tenantId },
        {
          uid: req.operator!.uid,
          email: req.operator!.email,
          displayName: req.operator!.name || req.operator!.email,
          role: req.operator!.role,
        }
      );
      res.status(201).json({ persisted: true });
    }
  );
}

