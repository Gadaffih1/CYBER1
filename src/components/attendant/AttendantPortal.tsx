import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Lock,
  Monitor,
  Pause,
  Play,
  Plus,
  Power,
  Printer,
  RefreshCw,
  RotateCcw,
  Square,
  Unlock,
} from 'lucide-react';
import type {
  AdminCommandType,
  AttendantPermissions,
  Customer,
  PricingPackage,
  SessionRecord,
  Tenant,
  UserProfile,
  Workstation,
  WorkstationCommand,
} from '../../types/domain';
import { backendApi } from '../../services/apiClient';
import {
  createCustomerRecord,
  persistAuthorizedSessionBundle,
  persistCommandAndWorkstationMutation,
} from '../../services/firestoreRepository';

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hrs > 0
    ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface PrintableReceipt {
  receiptNo: string;
  businessName: string;
  workstation: string;
  customer: string;
  packageName: string;
  minutes: number;
  amount: number;
  currency: string;
  method: string;
  reference: string;
  issuedAt: string;
  commandId: string;
}

interface Props {
  tenant: Tenant;
  currentUser: UserProfile;
  workstations: Workstation[];
  packages: PricingPackage[];
  customers: Customer[];
  sessions: SessionRecord[];
  commands: WorkstationCommand[];
  onRefresh: () => Promise<void>;
  onOpenAgentConsole: (ws: Workstation) => void;
}

const FULL_PERMS: AttendantPermissions = {
  canStartSession: true,
  canExtendSession: true,
  canPauseResume: true,
  canEndSession: true,
  canLockUnlock: true,
  canManageCustomers: true,
  canRestartPc: true,
};

export const AttendantPortal: React.FC<Props> = ({
  tenant,
  currentUser,
  workstations,
  packages,
  customers,
  sessions,
  commands,
  onRefresh,
  onOpenAgentConsole,
}) => {
  const activeWorkstations = useMemo(
    () => workstations.filter((w) => w.active !== false && w.registrationStatus !== 'DEACTIVATED'),
    [workstations]
  );

  const isOwnerOrManager =
    currentUser.role === 'BUSINESS_OWNER' || currentUser.role === 'BRANCH_MANAGER';
  const perms: AttendantPermissions = isOwnerOrManager
    ? FULL_PERMS
    : {
        canStartSession: currentUser.permissions?.canStartSession ?? true,
        canExtendSession: currentUser.permissions?.canExtendSession ?? true,
        canPauseResume: currentUser.permissions?.canPauseResume ?? true,
        canEndSession: currentUser.permissions?.canEndSession ?? true,
        canLockUnlock: currentUser.permissions?.canLockUnlock ?? true,
        canManageCustomers: currentUser.permissions?.canManageCustomers ?? true,
        canRestartPc: currentUser.permissions?.canRestartPc ?? false,
      };

  const [selectedWsId, setSelectedWsId] = useState<string>(activeWorkstations[0]?.id || '');
  const [selectedPkgId, setSelectedPkgId] = useState<string>(packages[0]?.id || '');
  const [customMinutes, setCustomMinutes] = useState<number>(60);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [quickCustomerName, setQuickCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<SessionRecord['paymentMethod']>('CASH');
  const [paymentRef, setPaymentRef] = useState('');
  const [statusMessage, setStatusMessage] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [receipt, setReceipt] = useState<PrintableReceipt | null>(null);
  const [sessionFilter, setSessionFilter] = useState<'ACTIVE' | 'EXPIRED'>('ACTIVE');

  const currency = tenant.currency || 'KES';

  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setTick(0);
  }, [workstations]);

  const selectedWs =
    activeWorkstations.find((w) => w.id === selectedWsId) || activeWorkstations[0] || null;
  const selectedPkg = packages.find((p) => p.id === selectedPkgId) || packages[0] || null;
  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) || null;

  useEffect(() => {
    if (selectedPkg) {
      setCustomMinutes(selectedPkg.durationMinutes);
    }
  }, [selectedPkgId]);

  const calculatedCharge = useMemo(() => {
    if (!selectedPkg) return 0;
    if (selectedPkg.billingType === 'COMPLIMENTARY' || paymentMethod === 'COMPLIMENTARY') return 0;
    if (selectedPkg.billingType === 'PER_MINUTE') {
      return Math.round(selectedPkg.price * customMinutes * 100) / 100;
    }
    if (selectedPkg.billingType === 'PER_HOUR') {
      const rate = selectedWs?.hourlyRateOverride || selectedPkg.price;
      return Math.round(((rate * customMinutes) / 60) * 100) / 100;
    }
    return selectedPkg.price;
  }, [selectedPkg, customMinutes, selectedWs, paymentMethod]);

  const showStatus = (kind: 'ok' | 'err', text: string) => {
    setStatusMessage({ kind, text });
    window.setTimeout(() => setStatusMessage(null), 6000);
  };

  const handleStartPaidSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedWs || !selectedPkg) return;

    if (selectedWs.lockState === 'SUSPENDED') {
      showStatus('err', `${selectedWs.name} is suspended. Reinstate before starting a session.`);
      return;
    }

    if (paymentMethod === 'PREPAID') {
      if (!selectedCustomer) {
        showStatus('err', 'Select a registered customer with prepaid wallet balance.');
        return;
      }
      if (selectedCustomer.prepaidBalance < calculatedCharge) {
        showStatus('err', `Insufficient prepaid balance (${currency} ${selectedCustomer.prepaidBalance}).`);
        return;
      }
    }

    setBusy(true);
    try {
      let customerRecord = selectedCustomer;
      if (!customerRecord && quickCustomerName.trim()) {
        const newId = await createCustomerRecord(tenant.id, {
          fullName: quickCustomerName.trim(),
          prepaidBalance: 0,
          outstandingBalance: 0,
          totalSessions: 0,
          status: 'ACTIVE',
        });
        customerRecord = {
          id: newId,
          tenantId: tenant.id,
          fullName: quickCustomerName.trim(),
          prepaidBalance: 0,
          outstandingBalance: 0,
          totalSessions: 0,
          status: 'ACTIVE',
        };
      }

      const idempotencyKey = `pos-${tenant.id}-${selectedWs.id}-${Date.now()}`;

      // Step 1: Authoritative server-side Payment -> Session Authorization -> HMAC START_SESSION command
      const authResp = await backendApi.authorizePaidSession({
        tenantId: tenant.id,
        branchId: selectedWs.branchId,
        workstationId: selectedWs.id,
        workstationName: selectedWs.name,
        deviceUid: selectedWs.deviceUid,
        customerName: customerRecord?.fullName || 'Walk-in Customer',
        billingType: paymentMethod === 'COMPLIMENTARY' ? 'COMPLIMENTARY' : selectedPkg.billingType,
        durationMinutes: customMinutes,
        basePackagePrice: selectedPkg.price,
        hourlyRateOverride: selectedWs.hourlyRateOverride,
        currency,
        paymentMethod,
        paymentReference: paymentRef.trim() || undefined,
        idempotencyKey,
        workstationSuspended: false,
      });

      // Step 2: Persist atomically to Firestore
      await persistAuthorizedSessionBundle({
        tenantId: tenant.id,
        workstation: selectedWs,
        customer: customerRecord,
        packageName: selectedPkg.name,
        billingType: selectedPkg.billingType,
        allocatedMinutes: customMinutes,
        graceMinutes: selectedPkg.graceMinutes ?? 2,
        amountCharged: authResp.pricing.totalCharge,
        currency,
        paymentMethod,
        paymentReference: authResp.payment.transactionRef,
        idempotencyKey,
        command: {
          commandId: authResp.command.commandId,
          status: authResp.command.status as WorkstationCommand['status'],
          nonce: authResp.command.nonce,
          signature: authResp.command.signature,
          expiresAt: authResp.command.expiresAt,
        },
      });

      setReceipt({
        receiptNo: authResp.payment.transactionRef,
        businessName: tenant.businessName,
        workstation: `PC-${String(selectedWs.computerNumber).padStart(2, '0')} (${selectedWs.name})`,
        customer: customerRecord?.fullName || 'Walk-in Customer',
        packageName: selectedPkg.name,
        minutes: customMinutes,
        amount: authResp.pricing.totalCharge,
        currency,
        method: paymentMethod,
        reference: authResp.payment.transactionRef,
        issuedAt: new Date().toLocaleString(),
        commandId: authResp.command.commandId,
      });

      setPaymentRef('');
      setQuickCustomerName('');
      await onRefresh();
      showStatus(
        'ok',
        `Payment recorded (${authResp.payment.transactionRef}) & signed START_SESSION command dispatched to ${selectedWs.name} (${authResp.command.status}).`
      );
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : 'Session authorisation failed. Workstation remains LOCKED.');
    } finally {
      setBusy(false);
    }
  };

  const handleWorkstationControl = async (
    ws: Workstation,
    commandType: AdminCommandType,
    deltaMinutes?: number
  ) => {
    setBusy(true);
    try {
      const resp = await backendApi.dispatchCommand({
        tenantId: tenant.id,
        workstationId: ws.id,
        workstationName: ws.name,
        deviceUid: ws.deviceUid,
        commandType,
        payload: deltaMinutes ? { deltaSeconds: deltaMinutes * 60 } : {},
        workstationSuspended: ws.lockState === 'SUSPENDED',
        hasAuthorizedPaidSession: Boolean(ws.activeSessionId),
      });

      const wsUpdates: Partial<Workstation> = {};
      let extraPayment:
        | { amount: number; currency: string; method: SessionRecord['paymentMethod']; reference: string }
        | undefined;

      if (commandType === 'LOCK' || commandType === 'END_SESSION') {
        wsUpdates.lockState = 'LOCKED';
        wsUpdates.activeSessionId = '';
        wsUpdates.currentCustomerName = '';
        wsUpdates.remainingSeconds = 0;
        wsUpdates.paymentStatus = 'NONE';
      } else if (commandType === 'UNLOCK') {
        wsUpdates.lockState = 'UNLOCKED';
      } else if (commandType === 'ADD_TIME' && deltaMinutes) {
        wsUpdates.remainingSeconds = (ws.remainingSeconds || 0) + deltaMinutes * 60;
        const extCharge = Math.round(((selectedPkg?.price || 100) / 60) * deltaMinutes);
        extraPayment = {
          amount: extCharge,
          currency,
          method: 'CASH',
          reference: `EXT-${Date.now().toString(36).toUpperCase()}`,
        };
      } else if (commandType === 'DEDUCT_TIME' && deltaMinutes) {
        wsUpdates.remainingSeconds = Math.max(0, (ws.remainingSeconds || 0) - deltaMinutes * 60);
      } else if (commandType === 'SUSPEND') {
        wsUpdates.lockState = 'SUSPENDED';
      } else if (commandType === 'REINSTATE') {
        wsUpdates.lockState = ws.activeSessionId ? 'UNLOCKED' : 'LOCKED';
      }

      await persistCommandAndWorkstationMutation({
        tenantId: tenant.id,
        workstation: ws,
        command: {
          commandId: resp.command.commandId,
          commandType,
          status: resp.command.status as WorkstationCommand['status'],
          nonce: resp.command.nonce,
          signature: resp.command.signature,
          expiresAt: resp.command.expiresAt,
          payloadSummary: deltaMinutes ? `${commandType} ${deltaMinutes}m` : commandType,
        },
        workstationUpdates: Object.keys(wsUpdates).length > 0 ? wsUpdates : undefined,
        sessionUpdates:
          ws.activeSessionId && (commandType === 'END_SESSION' || commandType === 'LOCK')
            ? { sessionId: ws.activeSessionId, updates: { status: 'ENDED', remainingSeconds: 0, endedAt: new Date().toISOString() } }
            : ws.activeSessionId && commandType === 'PAUSE_TIMER'
              ? { sessionId: ws.activeSessionId, updates: { status: 'PAUSED' } }
              : ws.activeSessionId && commandType === 'RESUME_TIMER'
                ? { sessionId: ws.activeSessionId, updates: { status: 'ACTIVE' } }
                : undefined,
        extraPayment,
      });

      await onRefresh();
      showStatus('ok', `${commandType} confirmed on ${ws.name} (Command ${resp.command.commandId} · ${resp.command.status}).`);
    } catch (err) {
      showStatus('err', err instanceof Error ? err.message : `${commandType} rejected.`);
    } finally {
      setBusy(false);
    }
  };

  const filteredSessions = useMemo(
    () =>
      sessions.filter((s) =>
        sessionFilter === 'ACTIVE'
          ? s.status === 'ACTIVE' || s.status === 'PAUSED' || s.status === 'PENDING_UNLOCK'
          : s.status === 'ENDED' || s.status === 'EXPIRED'
      ),
    [sessions, sessionFilter]
  );

  return (
    <div className="min-h-[calc(100vh-56px)] p-6">
      <div className="max-w-[1400px] mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-purple-200/80">
          <div>
            <p className="text-xs font-medium text-purple-700">Attendant Fast Counter POS · Tenant-Isolated</p>
            <h1 className="text-2xl font-bold text-purple-950 mt-0.5">{tenant.businessName} — Front Desk</h1>
          </div>
          <button
            type="button"
            onClick={() => void onRefresh()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-purple-900 bg-white border border-purple-200 hover:bg-purple-50 rounded-lg cursor-pointer"
          >
            <RefreshCw className="w-4 h-4 text-green-600" />
            Refresh Floor
          </button>
        </div>

        {statusMessage && (
          <div
            className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
              statusMessage.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <span>{statusMessage.text}</span>
            <button type="button" onClick={() => setStatusMessage(null)} className="text-xs underline">Dismiss</button>
          </div>
        )}

        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left 8 Columns: Fast Workstation Floor Cards */}
          <div className="xl:col-span-8 space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activeWorkstations.map((ws) => {
                const isSelected = selectedWs?.id === ws.id;
                const liveRem =
                  ws.lockState === 'UNLOCKED' && (ws.remainingSeconds || 0) > 0
                    ? Math.max(0, (ws.remainingSeconds || 0) - tick)
                    : ws.remainingSeconds || 0;
                const lastCmd = commands.find((c) => c.workstationId === ws.id);

                return (
                  <div
                    key={ws.id}
                    onClick={() => setSelectedWsId(ws.id)}
                    className={`bg-white border rounded-xl p-5 cursor-pointer transition-colors space-y-3 ${
                      isSelected ? 'border-purple-600 ring-2 ring-purple-600/20' : 'border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-bold text-slate-900">
                          PC-{String(ws.computerNumber).padStart(2, '0')} · {ws.name}
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {ws.online ? 'Online' : 'Offline'} · {ws.lockState} · Payment: {ws.paymentStatus || 'NONE'}
                        </p>
                      </div>
                      <div className="text-right">
                        <p
                          className={`font-mono text-xl font-bold tabular-nums ${
                            liveRem > 0 && liveRem <= 300
                              ? 'text-amber-600'
                              : liveRem > 0
                                ? 'text-emerald-700'
                                : 'text-slate-400'
                          }`}
                        >
                          {formatCountdown(liveRem)}
                        </p>
                        <p className="text-xs text-slate-500">
                          {ws.currentCustomerName || 'Available'}
                        </p>
                      </div>
                    </div>

                    {lastCmd && (
                      <p className="text-xs font-mono text-slate-500 border-t border-slate-100 pt-2">
                        Last ACK: {lastCmd.commandType} → {lastCmd.status}
                      </p>
                    )}

                    {/* Authorised Attendant Workstation Controls (Gated by Owner-Assigned Permissions) */}
                    <div
                      className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {perms.canLockUnlock && (
                        <>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'LOCK')} className="px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded">Lock</button>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'UNLOCK')} className="px-2 py-1 text-xs font-medium bg-purple-50 hover:bg-purple-100 text-purple-800 rounded">Unlock</button>
                        </>
                      )}
                      {perms.canExtendSession && (
                        <>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'ADD_TIME', 15)} className="px-2 py-1 text-xs font-medium bg-emerald-50 hover:bg-emerald-100 text-emerald-800 rounded">+15m</button>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'DEDUCT_TIME', 5)} className="px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded">-5m</button>
                        </>
                      )}
                      {perms.canPauseResume && (
                        <>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'PAUSE_TIMER')} className="px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded">Pause</button>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'RESUME_TIMER')} className="px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded">Resume</button>
                        </>
                      )}
                      {isOwnerOrManager && (
                        <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, ws.lockState === 'SUSPENDED' ? 'REINSTATE' : 'SUSPEND')} className="px-2 py-1 text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 rounded">{ws.lockState === 'SUSPENDED' ? 'Reinstate' : 'Suspend'}</button>
                      )}
                      {perms.canEndSession && (
                        <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'END_SESSION')} className="px-2 py-1 text-xs font-medium bg-red-50 hover:bg-red-100 text-red-700 rounded">End</button>
                      )}
                      {perms.canRestartPc && (
                        <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'RESTART')} className="px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded">Restart</button>
                      )}
                      {isOwnerOrManager && (
                        <>
                          <button type="button" disabled={busy} onClick={() => handleWorkstationControl(ws, 'SHUTDOWN')} className="px-2 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 rounded">Shut Down</button>
                          <button type="button" onClick={() => onOpenAgentConsole(ws)} className="px-2 py-1 text-xs font-medium text-purple-700 underline ml-auto">Screen</button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Active & Expired Sessions Ledger */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Shift Sessions</h2>
                <div className="flex gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setSessionFilter('ACTIVE')}
                    className={`px-3 py-1 text-xs font-medium rounded-md ${
                      sessionFilter === 'ACTIVE' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Active
                  </button>
                  <button
                    type="button"
                    onClick={() => setSessionFilter('EXPIRED')}
                    className={`px-3 py-1 text-xs font-medium rounded-md ${
                      sessionFilter === 'EXPIRED' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                    }`}
                  >
                    Ended / Expired
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Workstation</th>
                      <th className="px-4 py-2.5 font-semibold">Customer</th>
                      <th className="px-4 py-2.5 font-semibold">Allocated</th>
                      <th className="px-4 py-2.5 font-semibold">Payment</th>
                      <th className="px-4 py-2.5 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredSessions.map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{s.workstationName}</td>
                        <td className="px-4 py-2.5 text-slate-700">{s.customerName || 'Walk-in'}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{s.allocatedMinutes}m</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">
                          {currency} {s.amountCharged} ({s.paymentMethod})
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-800">{s.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right 4 Columns: Fast Session Checkout & Printable Thermal Receipt */}
          <div className="xl:col-span-4 space-y-5">
            <form onSubmit={handleStartPaidSession} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">Start Paid Customer Session</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Payment is recorded atomically before issuing the signed Windows unlock command.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">1. Selected Workstation</label>
                <select
                  value={selectedWs?.id || ''}
                  onChange={(e) => setSelectedWsId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white font-medium"
                >
                  {activeWorkstations.map((w) => (
                    <option key={w.id} value={w.id}>
                      PC-{String(w.computerNumber).padStart(2, '0')} · {w.name} ({w.lockState})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">2. Pricing Package</label>
                <select
                  value={selectedPkg?.id || ''}
                  onChange={(e) => setSelectedPkgId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} — {currency} {p.price} ({p.durationMinutes}m · {p.billingType})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">3. Duration (Minutes)</label>
                <input
                  type="number"
                  min={5}
                  max={720}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">4. Customer (Optional)</label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) => setSelectedCustomerId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white mb-2"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.fullName} (Prepaid: {currency} {c.prepaidBalance})
                    </option>
                  ))}
                </select>
                {!selectedCustomerId && perms.canManageCustomers && (
                  <input
                    value={quickCustomerName}
                    onChange={(e) => setQuickCustomerName(e.target.value)}
                    placeholder="Or register quick customer name..."
                    className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg"
                  />
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">5. Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as SessionRecord['paymentMethod'])}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="CASH">Cash</option>
                    <option value="MPESA">M-PESA</option>
                    <option value="PAYBILL">Paybill</option>
                    <option value="TILL">Till</option>
                    <option value="PREPAID">Prepaid Balance</option>
                    <option value="COMPLIMENTARY">Complimentary</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Receipt / M-PESA Code</label>
                  <input
                    value={paymentRef}
                    onChange={(e) => setPaymentRef(e.target.value)}
                    placeholder="Auto or M-PESA code"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              <div className="bg-slate-900 text-white rounded-xl p-4 flex items-center justify-between">
                <div>
                  <p className="text-xs text-slate-400">Calculated Session Charge</p>
                  <p className="text-xs text-slate-300 mt-0.5">{customMinutes} minutes · {paymentMethod}</p>
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums">
                  {currency} {calculatedCharge.toLocaleString()}
                </p>
              </div>

              <button
                type="submit"
                disabled={busy || !selectedWs || !perms.canStartSession}
                className="w-full py-3 text-sm font-semibold text-white bg-green-600 hover:bg-green-500 disabled:opacity-50 rounded-lg transition-colors"
              >
                {!perms.canStartSession
                  ? 'Session Start Permission Disabled'
                  : busy
                    ? 'Authorising & Dispatching Unlock...'
                    : 'Record Payment & Unlock Workstation'}
              </button>
            </form>

            {/* Printable Thermal Receipt */}
            {receipt && (
              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div id="gadsa-printable-receipt" className="font-mono text-xs space-y-1.5 text-slate-900">
                  <p className="text-center font-bold text-sm">{receipt.businessName}</p>
                  <p className="text-center text-slate-500">GADSA CYBER TIMER RECEIPT</p>
                  <div className="border-t border-dashed border-slate-300 my-2" />
                  <p>Receipt #: {receipt.receiptNo}</p>
                  <p>Date: {receipt.issuedAt}</p>
                  <p>Workstation: {receipt.workstation}</p>
                  <p>Customer: {receipt.customer}</p>
                  <p>Package: {receipt.packageName} ({receipt.minutes} min)</p>
                  <p>Method: {receipt.method}</p>
                  <div className="border-t border-dashed border-slate-300 my-2" />
                  <p className="font-bold text-sm">
                    TOTAL PAID: {receipt.currency} {receipt.amount.toLocaleString()}
                  </p>
                  <p className="text-[11px] text-slate-500">Unlock Cmd: {receipt.commandId}</p>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium text-yellow-300 bg-purple-800 hover:bg-purple-900 rounded-lg"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print Customer Receipt
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
