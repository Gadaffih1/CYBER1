import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer } from 'ws';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  requireOperatorAuth,
  verifyDeviceRequest,
  verifyWsOperatorToken,
  type OperatorRequest,
} from './server/security/authMiddleware.ts';
import { cryptoService } from './server/security/cryptoService.ts';
import {
  ADMIN_COMMANDS,
  controlEngine,
  type AdminCommandType,
} from './server/modules/control/commandEngine.ts';
import {
  calculateSessionCharge,
  standalonePaymentGateway,
} from './server/modules/billing/paymentGateway.interface.ts';
import { registerTalkSasaRoutes } from './server/routes/talksasaRoutes.ts';

const PORT = 3000;

const commandBodySchema = z.object({
  tenantId: z.string().min(1).max(128),
  workstationId: z.string().min(1).max(128),
  workstationName: z.string().max(80).optional(),
  deviceUid: z.string().min(1).max(128),
  commandType: z.enum(ADMIN_COMMANDS),
  payload: z.record(z.string(), z.unknown()).optional(),
  idempotencyKey: z.string().max(128).optional(),
  ttlSeconds: z.number().int().min(15).max(600).optional(),
  workstationSuspended: z.boolean().optional(),
  hasAuthorizedPaidSession: z.boolean().optional(),
});

const bulkCommandSchema = z.object({
  tenantId: z.string().min(1).max(128),
  commandType: z.enum(ADMIN_COMMANDS),
  targets: z
    .array(
      z.object({
        workstationId: z.string().min(1).max(128),
        workstationName: z.string().max(80).optional(),
        deviceUid: z.string().min(1).max(128),
        suspended: z.boolean().optional(),
      })
    )
    .min(1)
    .max(250),
  payload: z.record(z.string(), z.unknown()).optional(),
});

const authorizeSessionSchema = z.object({
  tenantId: z.string().min(1).max(128),
  branchId: z.string().min(1).max(128),
  workstationId: z.string().min(1).max(128),
  workstationName: z.string().max(80).optional(),
  deviceUid: z.string().min(1).max(128),
  customerName: z.string().max(120).optional(),
  billingType: z.enum(['FIXED_PACKAGE', 'PER_MINUTE', 'PER_HOUR', 'PROMOTIONAL', 'COMPLIMENTARY']),
  durationMinutes: z.number().int().min(1).max(1440),
  basePackagePrice: z.number().min(0),
  hourlyRateOverride: z.number().min(0).optional(),
  currency: z.string().min(1).max(8).default('KES'),
  paymentMethod: z.enum(['CASH', 'MPESA', 'PAYBILL', 'TILL', 'PREPAID', 'COMPLIMENTARY', 'OTHER']),
  paymentReference: z.string().max(100).optional(),
  idempotencyKey: z.string().min(8).max(128),
  workstationSuspended: z.boolean().optional(),
});

const policyDeploySchema = z.object({
  tenantId: z.string().min(1).max(128),
  policyId: z.string().min(1).max(128),
  scope: z.enum(['GLOBAL', 'BRANCH', 'WORKSTATION']),
  policyType: z.string().min(1).max(64),
  target: z.string().min(1).max(160),
  action: z.string().min(1).max(40),
  targets: z.array(
    z.object({
      workstationId: z.string().min(1).max(128),
      deviceUid: z.string().min(1).max(128),
    })
  ),
});

async function bootstrapServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  controlEngine.startMaintenanceLoop();

  // ===========================================================================
  // PUBLIC HEALTH & ARCHITECTURE INFO
  // ===========================================================================
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      service: 'GADSA Cyber Timer — TalkSasa Server Platform',
      host: process.env.TALKSASA_HOST || 'talksasa-primary.gadsasystems.co.ke',
      status: 'operational',
      timestamp: new Date().toISOString(),
    });
  });

  // ===========================================================================
  // TALKSASA HOSTED AUTH, ACCESS, SETTINGS & DATA ROUTES
  // ===========================================================================
  registerTalkSasaRoutes(app);

  // ===========================================================================
  // OPERATOR-AUTHENTICATED CENTRAL CONTROL ENGINE REST APIs
  // ===========================================================================
  app.get('/api/v1/monitoring/summary', requireOperatorAuth, (req: OperatorRequest, res) => {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    res.json(controlEngine.getMonitoringSnapshot(tenantId));
  });

  app.get('/api/v1/commands', requireOperatorAuth, (req: OperatorRequest, res) => {
    const tenantId = typeof req.query.tenantId === 'string' ? req.query.tenantId : undefined;
    res.json({ commands: controlEngine.listCommands(tenantId, 100) });
  });

  app.post('/api/v1/billing/calculate', requireOperatorAuth, (req: OperatorRequest, res) => {
    const parsed = z
      .object({
        billingType: z.enum([
          'FIXED_PACKAGE',
          'PER_MINUTE',
          'PER_HOUR',
          'PROMOTIONAL',
          'COMPLIMENTARY',
        ]),
        durationMinutes: z.number().int().min(1).max(1440),
        basePackagePrice: z.number().min(0),
        hourlyRateOverride: z.number().min(0).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid pricing calculation payload', issues: parsed.error.issues });
      return;
    }

    res.json(calculateSessionCharge(parsed.data));
  });

  /**
   * Payment-before-Unlock atomic authorization endpoint.
   * Calculates charge -> validates payment -> creates signed START_SESSION command.
   */
  app.post('/api/v1/sessions/authorize', requireOperatorAuth, async (req: OperatorRequest, res) => {
    const parsed = authorizeSessionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid session authorisation request', issues: parsed.error.issues });
      return;
    }

    const input = parsed.data;
    if (input.workstationSuspended) {
      res.status(409).json({
        error: 'Workstation is administratively suspended and cannot start a customer session.',
      });
      return;
    }

    const pricing = calculateSessionCharge({
      billingType: input.billingType,
      durationMinutes: input.durationMinutes,
      basePackagePrice: input.basePackagePrice,
      hourlyRateOverride: input.hourlyRateOverride,
    });

    const paymentResult = await standalonePaymentGateway.processPayment({
      tenantId: input.tenantId,
      amount: pricing.totalCharge,
      currency: input.currency,
      method: input.paymentMethod,
      reference: input.paymentReference,
      idempotencyKey: input.idempotencyKey,
    });

    if (!paymentResult.accepted) {
      res.status(402).json({
        error: paymentResult.message,
        unlocked: false,
      });
      return;
    }

    try {
      const { command, deduplicated } = controlEngine.createAndDispatchCommand({
        tenantId: input.tenantId,
        workstationId: input.workstationId,
        workstationName: input.workstationName,
        deviceUid: input.deviceUid,
        commandType: 'START_SESSION',
        payload: {
          durationMinutes: input.durationMinutes,
          allocatedSeconds: input.durationMinutes * 60,
          customerName: input.customerName ?? 'Walk-in Customer',
          amountCharged: pricing.totalCharge,
          paymentMethod: input.paymentMethod,
          paymentReference: paymentResult.transactionRef,
        },
        requestedByUid: req.operator!.uid,
        requestedByName: req.operator!.name || req.operator!.email,
        idempotencyKey: input.idempotencyKey,
        workstationSuspended: false,
        hasAuthorizedPaidSession: true,
      });

      res.status(201).json({
        authorized: true,
        deduplicated,
        pricing,
        payment: paymentResult,
        command,
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Unable to authorise session unlock.',
      });
    }
  });

  app.post('/api/v1/commands', requireOperatorAuth, (req: OperatorRequest, res) => {
    const parsed = commandBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid command payload', issues: parsed.error.issues });
      return;
    }

    try {
      const { command, deduplicated } = controlEngine.createAndDispatchCommand({
        ...parsed.data,
        requestedByUid: req.operator!.uid,
        requestedByName: req.operator!.name || req.operator!.email,
      });
      res.status(201).json({ command, deduplicated });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Command rejected by policy.',
      });
    }
  });

  app.post('/api/v1/commands/bulk', requireOperatorAuth, (req: OperatorRequest, res) => {
    const parsed = bulkCommandSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid bulk command payload', issues: parsed.error.issues });
      return;
    }

    try {
      const result = controlEngine.executeBulkCommand({
        ...parsed.data,
        requestedByUid: req.operator!.uid,
        requestedByName: req.operator!.name || req.operator!.email,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Bulk command rejected.',
      });
    }
  });

  /**
   * Provisions a Windows workstation enrollment bundle (device identity + HMAC secret)
   * for the C# GADSA.CyberTimer.Installer & AgentService.
   */
  app.post('/api/v1/devices/provision', requireOperatorAuth, (req: OperatorRequest, res) => {
    const parsed = z
      .object({
        tenantId: z.string().min(1).max(128),
        branchId: z.string().min(1).max(128),
        workstationId: z.string().min(1).max(128),
        deviceUid: z.string().min(3).max(128),
        computerNumber: z.number().int().min(1),
        businessName: z.string().min(1).max(140),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid device provisioning payload', issues: parsed.error.issues });
      return;
    }

    const secret = cryptoService.getOrProvisionDeviceSecret(
      parsed.data.tenantId,
      parsed.data.deviceUid
    );

    const baseUrl = process.env.APP_URL || `http://localhost:${PORT}`;
    const wsUrl = baseUrl.replace(/^http/, 'ws') + '/ws/agent';

    res.json({
      enrollmentConfig: {
        TenantId: parsed.data.tenantId,
        BranchId: parsed.data.branchId,
        WorkstationId: parsed.data.workstationId,
        DeviceUid: parsed.data.deviceUid,
        ComputerNumber: parsed.data.computerNumber,
        BusinessName: parsed.data.businessName,
        CloudApiBaseUrl: baseUrl,
        CloudWebSocketUrl: wsUrl,
        DeviceHmacSecret: secret,
        HeartbeatIntervalSeconds: 15,
        OfflineGraceLockEnabled: true,
        EnforceManagedCustomerAccount: true,
      },
    });
  });

  app.post('/api/v1/policies/deploy', requireOperatorAuth, (req: OperatorRequest, res) => {
    const parsed = policyDeploySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid policy deploy payload', issues: parsed.error.issues });
      return;
    }

    const dispatched: string[] = [];
    for (const target of parsed.data.targets) {
      const cmdType: AdminCommandType =
        parsed.data.policyType === 'INTERNET' && parsed.data.action === 'BLOCK'
          ? 'DISABLE_INTERNET'
          : parsed.data.policyType === 'INTERNET' && parsed.data.action === 'ALLOW'
            ? 'RESTORE_INTERNET'
            : 'CLOSE_APPLICATION';

      const { command } = controlEngine.createAndDispatchCommand({
        tenantId: parsed.data.tenantId,
        workstationId: target.workstationId,
        deviceUid: target.deviceUid,
        commandType: cmdType,
        payload: {
          policyId: parsed.data.policyId,
          scope: parsed.data.scope,
          policyType: parsed.data.policyType,
          target: parsed.data.target,
          action: parsed.data.action,
        },
        requestedByUid: req.operator!.uid,
        requestedByName: req.operator!.name || req.operator!.email,
      });
      dispatched.push(command.commandId);
    }

    res.json({ deployed: true, commandIds: dispatched });
  });

  // ===========================================================================
  // WINDOWS WORKSTATION AGENT REST ENDPOINTS (HMAC-SHA256 AUTHENTICATED)
  // ===========================================================================
  app.post('/api/v1/agent/heartbeat', verifyDeviceRequest, (req, res) => {
    const parsed = z
      .object({
        tenantId: z.string().min(1),
        workstationId: z.string().min(1),
        deviceUid: z.string().min(1),
        agentVersion: z.string().optional(),
        osVersion: z.string().optional(),
        lockState: z.string().optional(),
        remainingSeconds: z.number().int().min(0).optional(),
        activeSessionId: z.string().optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid heartbeat body' });
      return;
    }

    const state = controlEngine.recordHeartbeat(parsed.data);
    res.json({
      serverTime: new Date().toISOString(),
      status: 'OK',
      lockState: state.lockState,
    });
  });

  app.post('/api/v1/agent/ack', verifyDeviceRequest, (req, res) => {
    const parsed = z
      .object({
        commandId: z.string().min(1),
        tenantId: z.string().min(1),
        deviceUid: z.string().min(1),
        status: z.enum(['Acknowledged', 'Executing', 'Succeeded', 'Failed']),
        errorDetails: z.string().max(300).optional(),
        lockState: z.string().optional(),
        remainingSeconds: z.number().int().min(0).optional(),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid command acknowledgement payload' });
      return;
    }

    try {
      const updated = controlEngine.processAcknowledgement(parsed.data);
      if (!updated) {
        res.status(404).json({ error: 'Command not found' });
        return;
      }
      res.json({ acknowledged: true, command: updated });
    } catch (err) {
      res.status(403).json({ error: err instanceof Error ? err.message : 'ACK rejected' });
    }
  });

  // ===========================================================================
  // VITE / STATIC FRONTEND SERVING
  // ===========================================================================
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // ===========================================================================
  // HTTP + WEBSOCKET SERVER (/ws/agent & /ws/console) ON PORT 3000
  // ===========================================================================
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);

    if (url.pathname === '/ws/agent') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        const tenantId = url.searchParams.get('tenantId') ?? '';
        const workstationId = url.searchParams.get('workstationId') ?? '';
        const deviceUid = url.searchParams.get('deviceUid') ?? '';
        const agentVersion = url.searchParams.get('agentVersion') ?? '1.4.2-win';
        const osVersion = url.searchParams.get('osVersion') ?? 'Windows 11 Pro 23H2';

        if (!tenantId || !workstationId || !deviceUid) {
          ws.close(1008, 'Missing tenantId, workstationId, or deviceUid');
          return;
        }

        controlEngine.registerAgentSocket(
          tenantId,
          workstationId,
          deviceUid,
          { agentVersion, osVersion },
          ws
        );

        ws.send(
          JSON.stringify({
            type: 'WELCOME',
            serverTime: new Date().toISOString(),
            tenantId,
            deviceUid,
            deviceSecretHint: cryptoService
              .getOrProvisionDeviceSecret(tenantId, deviceUid)
              .slice(0, 8),
          })
        );

        ws.on('message', (raw) => {
          try {
            const msg = JSON.parse(String(raw));
            if (msg.type === 'HEARTBEAT') {
              controlEngine.recordHeartbeat({
                tenantId,
                workstationId,
                deviceUid,
                lockState: msg.lockState,
                remainingSeconds: msg.remainingSeconds,
                activeSessionId: msg.activeSessionId,
              });
              ws.send(JSON.stringify({ type: 'HEARTBEAT_ACK', serverTime: new Date().toISOString() }));
            } else if (msg.type === 'COMMAND_ACK' && msg.commandId) {
              controlEngine.processAcknowledgement({
                commandId: msg.commandId,
                tenantId,
                deviceUid,
                status: msg.status ?? 'Succeeded',
                errorDetails: msg.errorDetails,
                lockState: msg.lockState,
                remainingSeconds: msg.remainingSeconds,
              });
            }
          } catch {
            // Ignore malformed client frames safely
          }
        });

        ws.on('close', () => {
          controlEngine.unregisterAgentSocket(ws);
        });
      });
      return;
    }

    if (url.pathname === '/ws/console') {
      const token = url.searchParams.get('token') ?? '';
      const tenantScope = url.searchParams.get('tenantId') ?? '*';
      const operator = await verifyWsOperatorToken(token);
      if (!operator) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        controlEngine.registerConsoleSubscriber({
          socket: ws,
          tenantId: tenantScope,
          uid: operator.uid,
        });

        ws.send(
          JSON.stringify({
            type: 'CONSOLE_INIT',
            snapshot: controlEngine.getMonitoringSnapshot(
              tenantScope === '*' ? undefined : tenantScope
            ),
          })
        );

        ws.on('close', () => {
          controlEngine.unregisterConsoleSubscriber(ws);
        });
      });
      return;
    }

    socket.destroy();
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`GADSA Cyber Timer server running on http://0.0.0.0:${PORT}`);
  });
}

bootstrapServer().catch((err) => {
  console.error('Failed to start GADSA Cyber Timer server:', err);
  process.exit(1);
});
