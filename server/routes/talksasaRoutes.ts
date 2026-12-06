import type { Express, Response } from 'express';
import { z } from 'zod';
import { requireOperatorAuth, type OperatorRequest } from '../security/authMiddleware.ts';
import { issueTalkSasaToken, revokeTalkSasaToken } from '../security/talksasaAuth.ts';
import { talksasaStore } from '../storage/talksasaStore.ts';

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
  res.status(403).json({ error: 'Forbidden: cross-tenant data access denied.' });
  return false;
}

const credentialsSchema = z.object({
  email: z.string().email().max(200),
  password: z.string().min(8).max(160),
});

export function registerTalkSasaRoutes(app: Express): void {
  // ===========================================================================
  // TALKSASA SERVER AUTHENTICATION & FIRST-RUN SADC CLAIM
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
        error: 'Invalid email or password on TalkSasa server.',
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
      details: `Authenticated ${user.email} (${user.role}) on TalkSasa host.`,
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
  // PLATFORM (SUPER ADMIN) DATA ENDPOINTS ON TALKSASA SERVER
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
    talksasaStore.recordAudit({
      ...parsed.data,
      actorUid: req.operator!.uid,
      actorEmail: req.operator!.email,
    });
    res.status(201).json({ recorded: true });
  });

  // ===========================================================================
  // TENANT-ISOLATED WORKSPACE & OPERATIONS ON TALKSASA SERVER
  // ===========================================================================
  app.get(
    '/api/v1/talksasa/tenants/:tenantId/workspace',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;

      const tenant = talksasaStore.getTenantById(tenantId);
      const requestedCustomers = req.query.includeCustomers !== 'false';
      // Enforce Super Admin customer PII privacy barrier
      const canViewCustomers =
        requestedCustomers &&
        (req.operator!.role !== 'SUPER_ADMIN' ||
          tenant?.ownerUid === req.operator!.uid ||
          req.operator!.tenantId === tenantId);

      res.json(talksasaStore.getTenantWorkspace(tenantId, canViewCustomers));
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/branches',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      const id = talksasaStore.createBranch(tenantId, req.body ?? {});
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/workstations',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      const id = talksasaStore.createWorkstation(tenantId, req.body ?? {}, {
        uid: req.operator!.uid,
        email: req.operator!.email,
        role: req.operator!.role,
      });
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/packages',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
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
      if (!requireTenantAccess(req, res, tenantId)) return;
      const schema = z.object({
        displayName: z.string().min(1).max(120),
        email: z.string().email().max(200),
        role: z.enum(['BRANCH_MANAGER', 'ATTENDANT']),
        branchId: z.string().min(1),
        password: z.string().min(8).max(120).optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid staff member payload' });
        return;
      }
      const id = talksasaStore.createStaffMember(tenantId, parsed.data);
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/expenses',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      const id = talksasaStore.createExpense(tenantId, req.body ?? {});
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/policies',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
      const id = talksasaStore.createPolicy(tenantId, req.body ?? {}, req.operator!.email);
      res.status(201).json({ id });
    }
  );

  app.post(
    '/api/v1/talksasa/tenants/:tenantId/policies/:policyId/rollback',
    requireOperatorAuth,
    (req: OperatorRequest, res) => {
      const tenantId = req.params.tenantId;
      if (!requireTenantAccess(req, res, tenantId)) return;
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
      if (!requireTenantAccess(req, res, tenantId)) return;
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
