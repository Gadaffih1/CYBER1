import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import { cryptoService, type SignedCommandEnvelope } from '../../security/cryptoService.ts';

export const ADMIN_COMMANDS = [
  'LOCK',
  'UNLOCK',
  'START_SESSION',
  'ADD_TIME',
  'DEDUCT_TIME',
  'PAUSE_TIMER',
  'RESUME_TIMER',
  'SUSPEND',
  'REINSTATE',
  'END_SESSION',
  'CLOSE_APPLICATION',
  'DISABLE_INTERNET',
  'RESTORE_INTERNET',
  'RESTART',
  'SHUTDOWN',
  'MAINTENANCE_MODE',
] as const;

export type AdminCommandType = (typeof ADMIN_COMMANDS)[number];

export type CommandStatus =
  | 'Pending'
  | 'Delivered'
  | 'Acknowledged'
  | 'Executing'
  | 'Succeeded'
  | 'Failed'
  | 'Expired';

export interface CommandRecord {
  commandId: string;
  tenantId: string;
  workstationId: string;
  workstationName?: string;
  deviceUid: string;
  commandType: AdminCommandType;
  payload: Record<string, unknown>;
  createdAt: string;
  expiresAt: string;
  requestedByUid: string;
  requestedByName: string;
  status: CommandStatus;
  acknowledgedAt?: string;
  completedAt?: string;
  errorDetails?: string;
  nonce: string;
  signature: string;
  idempotencyKey: string;
  retryCount: number;
}

export interface AgentConnectionState {
  tenantId: string;
  workstationId: string;
  deviceUid: string;
  agentVersion: string;
  osVersion: string;
  lockState: string;
  remainingSeconds: number;
  activeSessionId?: string;
  offlineSimulated?: boolean;
  lastHeartbeatAt: string;
  socket?: WebSocket;
}

interface ConsoleSubscriber {
  socket: WebSocket;
  tenantId: string | '*';
  uid: string;
}

const SAFE_RETRY_COMMANDS = new Set<AdminCommandType>([
  'LOCK',
  'SUSPEND',
  'DISABLE_INTERNET',
  'MAINTENANCE_MODE',
  'CLOSE_APPLICATION',
]);

const DEFAULT_COMMAND_TTL_SECONDS = 90;

export class CentralWorkstationControlEngine {
  private readonly commands = new Map<string, CommandRecord>();
  private readonly idempotencyIndex = new Map<string, string>();
  private readonly agents = new Map<string, AgentConnectionState>();
  private readonly consoles = new Set<ConsoleSubscriber>();
  private sweepTimer: NodeJS.Timeout | null = null;

  public startMaintenanceLoop(): void {
    if (this.sweepTimer) return;
    this.sweepTimer = setInterval(() => {
      this.expireStaleCommands();
      this.retryUndeliveredSafeCommands();
    }, 5000);
    this.sweepTimer.unref?.();
  }

  public stopMaintenanceLoop(): void {
    if (this.sweepTimer) {
      clearInterval(this.sweepTimer);
      this.sweepTimer = null;
    }
  }

  private agentKey(tenantId: string, deviceUid: string): string {
    return `${tenantId}:${deviceUid}`;
  }

  public registerConsoleSubscriber(subscriber: ConsoleSubscriber): void {
    this.consoles.add(subscriber);
  }

  public unregisterConsoleSubscriber(socket: WebSocket): void {
    for (const sub of this.consoles) {
      if (sub.socket === socket) {
        this.consoles.delete(sub);
      }
    }
  }

  public registerAgentSocket(
    tenantId: string,
    workstationId: string,
    deviceUid: string,
    meta: { agentVersion?: string; osVersion?: string; lockState?: string; remainingSeconds?: number },
    socket: WebSocket
  ): AgentConnectionState {
    const key = this.agentKey(tenantId, deviceUid);
    const state: AgentConnectionState = {
      tenantId,
      workstationId,
      deviceUid,
      agentVersion: meta.agentVersion ?? '1.4.2-win',
      osVersion: meta.osVersion ?? 'Windows 11 Pro 23H2',
      lockState: meta.lockState ?? 'LOCKED',
      remainingSeconds: meta.remainingSeconds ?? 0,
      lastHeartbeatAt: new Date().toISOString(),
      socket,
    };
    this.agents.set(key, state);

    this.broadcastToConsoles(tenantId, {
      type: 'AGENT_STATUS',
      data: this.serializeAgent(state),
    });

    // Deliver any pending unexpired commands queued for this device
    for (const cmd of this.commands.values()) {
      if (
        cmd.tenantId === tenantId &&
        cmd.deviceUid === deviceUid &&
        cmd.status === 'Pending' &&
        Date.parse(cmd.expiresAt) > Date.now()
      ) {
        this.deliverToAgent(cmd);
      }
    }

    return state;
  }

  public unregisterAgentSocket(socket: WebSocket): void {
    for (const [key, agent] of this.agents.entries()) {
      if (agent.socket === socket) {
        agent.socket = undefined;
        this.agents.set(key, agent);
        this.broadcastToConsoles(agent.tenantId, {
          type: 'AGENT_STATUS',
          data: this.serializeAgent(agent),
        });
      }
    }
  }

  public recordHeartbeat(params: {
    tenantId: string;
    workstationId: string;
    deviceUid: string;
    agentVersion?: string;
    osVersion?: string;
    lockState?: string;
    remainingSeconds?: number;
    activeSessionId?: string;
  }): AgentConnectionState {
    const key = this.agentKey(params.tenantId, params.deviceUid);
    const existing = this.agents.get(key);
    const updated: AgentConnectionState = {
      tenantId: params.tenantId,
      workstationId: params.workstationId,
      deviceUid: params.deviceUid,
      agentVersion: params.agentVersion ?? existing?.agentVersion ?? '1.4.2-win',
      osVersion: params.osVersion ?? existing?.osVersion ?? 'Windows 11 Pro',
      lockState: params.lockState ?? existing?.lockState ?? 'LOCKED',
      remainingSeconds: params.remainingSeconds ?? existing?.remainingSeconds ?? 0,
      activeSessionId: params.activeSessionId ?? existing?.activeSessionId,
      lastHeartbeatAt: new Date().toISOString(),
      socket: existing?.socket,
    };
    this.agents.set(key, updated);
    this.broadcastToConsoles(params.tenantId, {
      type: 'AGENT_HEARTBEAT',
      data: this.serializeAgent(updated),
    });
    return updated;
  }

  /**
   * Creates an authenticated, tenant-bound, expiry-checked, idempotent remote command
   * and immediately dispatches it over WebSocket if the Windows agent is connected.
   */
  public createAndDispatchCommand(input: {
    tenantId: string;
    workstationId: string;
    workstationName?: string;
    deviceUid: string;
    commandType: AdminCommandType;
    payload?: Record<string, unknown>;
    requestedByUid: string;
    requestedByName: string;
    idempotencyKey?: string;
    ttlSeconds?: number;
    workstationSuspended?: boolean;
    hasAuthorizedPaidSession?: boolean;
  }): { command: CommandRecord; deduplicated: boolean } {
    // CRITICAL SECURITY INVARIANT:
    // Never allow UNLOCK or START_SESSION on a suspended workstation or without paid authorization.
    if (
      (input.commandType === 'UNLOCK' || input.commandType === 'START_SESSION') &&
      input.workstationSuspended
    ) {
      throw new Error('Command denied: workstation is administratively suspended.');
    }

    if (
      (input.commandType === 'UNLOCK' || input.commandType === 'START_SESSION') &&
      input.hasAuthorizedPaidSession === false
    ) {
      throw new Error(
        'Command denied: workstation cannot unlock without an authorised paid or complimentary session.'
      );
    }

    const idemKey =
      input.idempotencyKey?.trim() ||
      `cmd-${input.tenantId}-${input.deviceUid}-${input.commandType}-${crypto.randomUUID()}`;
    const scopedIdem = `${input.tenantId}:${idemKey}`;

    const existingCommandId = this.idempotencyIndex.get(scopedIdem);
    if (existingCommandId) {
      const existing = this.commands.get(existingCommandId);
      if (existing) {
        return { command: existing, deduplicated: true };
      }
    }

    const commandId = `cmd_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const now = new Date();
    const ttl = Math.max(15, Math.min(600, input.ttlSeconds ?? DEFAULT_COMMAND_TTL_SECONDS));
    const expiresAt = new Date(now.getTime() + ttl * 1000).toISOString();
    const nonce = crypto.randomBytes(16).toString('hex');

    const envelope = cryptoService.signCommand({
      commandId,
      tenantId: input.tenantId,
      workstationId: input.workstationId,
      deviceUid: input.deviceUid,
      commandType: input.commandType,
      payload: input.payload ?? {},
      issuedAt: now.toISOString(),
      expiresAt,
      nonce,
    });

    const record: CommandRecord = {
      commandId,
      tenantId: input.tenantId,
      workstationId: input.workstationId,
      workstationName: input.workstationName,
      deviceUid: input.deviceUid,
      commandType: input.commandType,
      payload: input.payload ?? {},
      createdAt: now.toISOString(),
      expiresAt,
      requestedByUid: input.requestedByUid,
      requestedByName: input.requestedByName,
      status: 'Pending',
      nonce,
      signature: envelope.signature,
      idempotencyKey: idemKey,
      retryCount: 0,
    };

    this.commands.set(commandId, record);
    this.idempotencyIndex.set(scopedIdem, commandId);

    this.broadcastToConsoles(record.tenantId, {
      type: 'COMMAND_UPDATE',
      data: record,
    });

    this.deliverToAgent(record, envelope);

    return { command: record, deduplicated: false };
  }

  /**
   * Bulk workstation command controller.
   * Explicitly forbids bulk UNLOCK / START_SESSION so payment and suspension rules are never bypassed.
   */
  public executeBulkCommand(input: {
    tenantId: string;
    commandType: AdminCommandType;
    targets: Array<{
      workstationId: string;
      workstationName?: string;
      deviceUid: string;
      suspended?: boolean;
    }>;
    requestedByUid: string;
    requestedByName: string;
    payload?: Record<string, unknown>;
  }): { results: CommandRecord[]; rejectedCount: number } {
    if (input.commandType === 'UNLOCK' || input.commandType === 'START_SESSION') {
      throw new Error(
        'Bulk UNLOCK / START_SESSION is prohibited: each workstation requires individual paid session authorisation.'
      );
    }

    const results: CommandRecord[] = [];
    let rejectedCount = 0;

    for (const target of input.targets) {
      try {
        const { command } = this.createAndDispatchCommand({
          tenantId: input.tenantId,
          workstationId: target.workstationId,
          workstationName: target.workstationName,
          deviceUid: target.deviceUid,
          commandType: input.commandType,
          payload: input.payload,
          requestedByUid: input.requestedByUid,
          requestedByName: input.requestedByName,
          workstationSuspended: target.suspended,
        });
        results.push(command);
      } catch {
        rejectedCount += 1;
      }
    }

    return { results, rejectedCount };
  }

  public processAcknowledgement(ack: {
    commandId: string;
    tenantId: string;
    deviceUid: string;
    status: 'Acknowledged' | 'Executing' | 'Succeeded' | 'Failed';
    errorDetails?: string;
    lockState?: string;
    remainingSeconds?: number;
  }): CommandRecord | null {
    const cmd = this.commands.get(ack.commandId);
    if (!cmd) return null;
    if (cmd.tenantId !== ack.tenantId || cmd.deviceUid !== ack.deviceUid) {
      throw new Error('Cross-tenant or mismatched device acknowledgement rejected.');
    }

    const nowIso = new Date().toISOString();
    cmd.status = ack.status;
    if (!cmd.acknowledgedAt) {
      cmd.acknowledgedAt = nowIso;
    }
    if (ack.status === 'Succeeded' || ack.status === 'Failed') {
      cmd.completedAt = nowIso;
    }
    if (ack.errorDetails) {
      cmd.errorDetails = ack.errorDetails;
    }
    this.commands.set(cmd.commandId, cmd);

    // Update live agent state if reported
    const key = this.agentKey(ack.tenantId, ack.deviceUid);
    const agent = this.agents.get(key);
    if (agent) {
      if (ack.lockState) agent.lockState = ack.lockState;
      if (typeof ack.remainingSeconds === 'number') agent.remainingSeconds = ack.remainingSeconds;
      agent.lastHeartbeatAt = nowIso;
      this.agents.set(key, agent);
      this.broadcastToConsoles(ack.tenantId, {
        type: 'AGENT_STATUS',
        data: this.serializeAgent(agent),
      });
    }

    this.broadcastToConsoles(cmd.tenantId, {
      type: 'COMMAND_UPDATE',
      data: cmd,
    });

    return cmd;
  }

  public listCommands(tenantId?: string, limit = 100): CommandRecord[] {
    const items = Array.from(this.commands.values())
      .filter((c) => !tenantId || c.tenantId === tenantId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    return items.slice(0, limit);
  }

  public getMonitoringSnapshot(tenantId?: string) {
    const agents = Array.from(this.agents.values())
      .filter((a) => !tenantId || a.tenantId === tenantId)
      .map((a) => this.serializeAgent(a));
    const commands = this.listCommands(tenantId, 200);

    return {
      connectedWsAgents: agents.filter((a) => a.wsConnected).length,
      trackedAgents: agents.length,
      activeConsoleSubscribers: this.consoles.size,
      replayAttacksBlocked: cryptoService.getReplayBlocksCount(),
      commandBreakdown: {
        Pending: commands.filter((c) => c.status === 'Pending').length,
        Delivered: commands.filter((c) => c.status === 'Delivered').length,
        Acknowledged: commands.filter((c) => c.status === 'Acknowledged').length,
        Executing: commands.filter((c) => c.status === 'Executing').length,
        Succeeded: commands.filter((c) => c.status === 'Succeeded').length,
        Failed: commands.filter((c) => c.status === 'Failed').length,
        Expired: commands.filter((c) => c.status === 'Expired').length,
      },
      agents,
      recentCommands: commands.slice(0, 30),
    };
  }

  private deliverToAgent(cmd: CommandRecord, preSigned?: SignedCommandEnvelope): boolean {
    const agent = this.agents.get(this.agentKey(cmd.tenantId, cmd.deviceUid));
    if (!agent?.socket || agent.socket.readyState !== 1) {
      return false;
    }

    const envelope: SignedCommandEnvelope =
      preSigned ??
      ({
        commandId: cmd.commandId,
        tenantId: cmd.tenantId,
        workstationId: cmd.workstationId,
        deviceUid: cmd.deviceUid,
        commandType: cmd.commandType,
        payload: cmd.payload,
        issuedAt: cmd.createdAt,
        expiresAt: cmd.expiresAt,
        nonce: cmd.nonce,
        signature: cmd.signature,
      } satisfies SignedCommandEnvelope);

    try {
      agent.socket.send(
        JSON.stringify({
          type: 'WORKSTATION_COMMAND',
          envelope,
        })
      );
      cmd.status = 'Delivered';
      this.commands.set(cmd.commandId, cmd);
      this.broadcastToConsoles(cmd.tenantId, {
        type: 'COMMAND_UPDATE',
        data: cmd,
      });
      return true;
    } catch (err) {
      cmd.errorDetails = err instanceof Error ? err.message : 'WebSocket send error';
      this.commands.set(cmd.commandId, cmd);
      return false;
    }
  }

  private expireStaleCommands(): void {
    const now = Date.now();
    for (const cmd of this.commands.values()) {
      if (
        (cmd.status === 'Pending' || cmd.status === 'Delivered') &&
        Date.parse(cmd.expiresAt) <= now
      ) {
        cmd.status = 'Expired';
        cmd.errorDetails = 'Command TTL elapsed before agent execution confirmation.';
        this.commands.set(cmd.commandId, cmd);
        this.broadcastToConsoles(cmd.tenantId, {
          type: 'COMMAND_UPDATE',
          data: cmd,
        });
      }
    }
  }

  private retryUndeliveredSafeCommands(): void {
    const now = Date.now();
    for (const cmd of this.commands.values()) {
      if (
        cmd.status === 'Pending' &&
        SAFE_RETRY_COMMANDS.has(cmd.commandType) &&
        cmd.retryCount < 3 &&
        Date.parse(cmd.expiresAt) > now
      ) {
        cmd.retryCount += 1;
        this.deliverToAgent(cmd);
      }
    }
  }

  private serializeAgent(a: AgentConnectionState) {
    return {
      tenantId: a.tenantId,
      workstationId: a.workstationId,
      deviceUid: a.deviceUid,
      agentVersion: a.agentVersion,
      osVersion: a.osVersion,
      lockState: a.lockState,
      remainingSeconds: a.remainingSeconds,
      activeSessionId: a.activeSessionId,
      lastHeartbeatAt: a.lastHeartbeatAt,
      wsConnected: Boolean(a.socket && a.socket.readyState === 1),
    };
  }

  private broadcastToConsoles(tenantId: string, message: Record<string, unknown>): void {
    const serialized = JSON.stringify(message);
    for (const sub of this.consoles) {
      if (sub.socket.readyState !== 1) continue;
      if (sub.tenantId === '*' || sub.tenantId === tenantId) {
        try {
          sub.socket.send(serialized);
        } catch {
          // Ignore dropped socket; close handler cleans up
        }
      }
    }
  }
}

export const controlEngine = new CentralWorkstationControlEngine();
