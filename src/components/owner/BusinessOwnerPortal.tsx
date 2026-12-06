import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bell,
  Building,
  CheckSquare,
  Clock,
  CreditCard,
  Download,
  FileText,
  GitBranch,
  LayoutDashboard,
  Lock,
  Monitor,
  Pause,
  Play,
  Plus,
  Power,
  Receipt,
  RefreshCw,
  RotateCcw,
  Settings,
  Shield,
  Sliders,
  Square,
  Tag,
  Terminal,
  Unlock,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type {
  AdminCommandType,
  AttendantPermissions,
  AuditLog,
  Branch,
  Customer,
  ExpenseRecord,
  PaymentRecord,
  PlatformNotification,
  PolicyRule,
  PricingPackage,
  SessionRecord,
  Tenant,
  UserProfile,
  Workstation,
  WorkstationCommand,
  WorkstationInstallCode,
} from '../../types/domain';
import {
  createCustomerRecord,
  createExpenseRecord,
  createPricingPackage,
  createStaffMember,
  createTenantBranch,
  createTenantWorkstation,
  fetchWindowsInstallerScript,
  generateWorkstationInstallCode,
  markNotificationRead,
  persistCommandAndWorkstationMutation,
  revokeWorkstationInstallCode,
  topUpCustomerBalance,
  updateStaffMember,
  updateTenantRecord,
  updateTenantWorkstation,
} from '../../services/firestoreRepository';
import { backendApi } from '../../services/apiClient';
import { ReportsAndBIModule } from './ReportsAndBIModule';
import { SecurityPolicyModule } from './SecurityPolicyModule';

export type OwnerTab =
  | 'dashboard'
  | 'workstations'
  | 'control'
  | 'sessions'
  | 'customers'
  | 'attendants'
  | 'pricing'
  | 'payments'
  | 'reports'
  | 'expenses'
  | 'branches'
  | 'restrictions'
  | 'notifications'
  | 'subscription'
  | 'settings';

const OWNER_NAV: Array<{ id: OwnerTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'workstations', label: 'Workstations', icon: Monitor },
  { id: 'control', label: 'Computer Control Centre', icon: Terminal },
  { id: 'sessions', label: 'Sessions', icon: Clock },
  { id: 'customers', label: 'Customers', icon: Users },
  { id: 'attendants', label: 'Attendants', icon: UserCheck },
  { id: 'pricing', label: 'Pricing & Packages', icon: Tag },
  { id: 'payments', label: 'Payments', icon: CreditCard },
  { id: 'reports', label: 'Reports & BI', icon: BarChart3 },
  { id: 'expenses', label: 'Expenses', icon: Receipt },
  { id: 'branches', label: 'Branches', icon: GitBranch },
  { id: 'restrictions', label: 'Application Restrictions', icon: Shield },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'subscription', label: 'Subscription', icon: Building },
  { id: 'settings', label: 'Settings', icon: Settings },
];

function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hrs > 0
    ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface Props {
  tenant: Tenant;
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
  liveCommands: Array<{ commandId: string; status: string; acknowledgedAt?: string; errorDetails?: string }>;
  onRefresh: () => Promise<void>;
  onOpenAttendant: () => void;
  onOpenAgentConsole: (workstation: Workstation) => void;
}

const DEFAULT_STAFF_PERMS: AttendantPermissions = {
  canStartSession: true,
  canExtendSession: true,
  canPauseResume: true,
  canEndSession: true,
  canLockUnlock: true,
  canManageCustomers: true,
  canRestartPc: false,
};

export const BusinessOwnerPortal: React.FC<Props> = ({
  tenant,
  branches,
  workstations,
  packages,
  customers,
  sessions,
  payments,
  commands,
  expenses,
  policies,
  staff,
  installCodes,
  auditLogs,
  notifications,
  liveCommands,
  onRefresh,
  onOpenAttendant,
  onOpenAgentConsole,
}) => {
  const [activeTab, setActiveTab] = useState<OwnerTab>('dashboard');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tickOffset, setTickOffset] = useState(0);

  // Control Centre bulk selection
  const [selectedWsIds, setSelectedWsIds] = useState<string[]>([]);
  const [bulkBranchFilter, setBulkBranchFilter] = useState('ALL');
  const [provisionBundle, setProvisionBundle] = useState<Record<string, unknown> | null>(null);

  // Autonomous installation code & workstation editing state
  const [newCodeForm, setNewCodeForm] = useState({
    branchId: branches[0]?.id || '',
    label: 'Front Floor Batch',
    expiresInHours: 24,
    maxUses: 5,
  });
  const [editingWsId, setEditingWsId] = useState<string | null>(null);
  const [editWsDraft, setEditWsDraft] = useState({ name: '', computerNumber: 1, branchId: '' });

  // Forms
  const [newWs, setNewWs] = useState({
    branchId: branches[0]?.id || '',
    computerNumber: workstations.length + 1,
    name: '',
    deviceUid: '',
    osVersion: 'Windows 11 Pro 23H2',
  });
  const [newBranch, setNewBranch] = useState({ name: '', code: '', address: '', managerName: '', workstationCapacity: 20 });
  const [newPkg, setNewPkg] = useState({
    name: '',
    billingType: 'FIXED_PACKAGE' as PricingPackage['billingType'],
    durationMinutes: 60,
    price: 100,
    graceMinutes: 3,
    timeBand: 'ALL_DAY' as NonNullable<PricingPackage['timeBand']>,
  });
  const [newCustomer, setNewCustomer] = useState({ fullName: '', phone: '', membershipCode: '', prepaidBalance: 0 });
  const [newStaff, setNewStaff] = useState<{
    displayName: string;
    email: string;
    password: string;
    role: 'ATTENDANT' | 'BRANCH_MANAGER';
    branchId: string;
    permissions: AttendantPermissions;
  }>({
    displayName: '',
    email: '',
    password: '',
    role: 'ATTENDANT',
    branchId: branches[0]?.id || '',
    permissions: { ...DEFAULT_STAFF_PERMS },
  });
  const [newExpense, setNewExpense] = useState({
    category: 'INTERNET' as ExpenseRecord['category'],
    description: '',
    amount: 0,
    paymentMethod: 'MPESA',
    incurredDate: new Date().toISOString().slice(0, 10),
  });
  const [bizSettings, setBizSettings] = useState({
    businessName: tenant.businessName,
    phone: tenant.phone || '',
    city: tenant.city || '',
    welcomeMessage: tenant.welcomeMessage || '',
  });

  const currency = tenant.currency || 'KES';
  const activeWorkstationCount = workstations.filter(
    (w) => w.active !== false && w.registrationStatus !== 'DEACTIVATED'
  ).length;
  const remainingQuota = Math.max(0, tenant.workstationLimit - activeWorkstationCount);

  const handleDownloadInstallerScript = async (code?: string, branchName?: string) => {
    setBusy(true);
    try {
      const res = await fetchWindowsInstallerScript(tenant.id, { code, branchName });
      const blob = new Blob([res.content], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename;
      a.click();
      URL.revokeObjectURL(url);
      showBanner('ok', `Downloaded Windows 10/11 installer script (${res.filename}). Run in Elevated PowerShell on each PC.`);
    } catch (err) {
      showBanner('err', err instanceof Error ? err.message : 'Unable to generate Windows installer script.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const id = window.setInterval(() => setTickOffset((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setTickOffset(0);
  }, [workstations]);

  const showBanner = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  // Merge live WebSocket command acknowledgements onto persisted commands
  const mergedCommands = useMemo(() => {
    const liveMap = new Map(liveCommands.map((c) => [c.commandId, c]));
    return commands.map((c) => {
      const live = liveMap.get(c.commandId);
      return live
        ? {
            ...c,
            status: live.status as WorkstationCommand['status'],
            acknowledgedAt: live.acknowledgedAt || c.acknowledgedAt,
            errorDetails: live.errorDetails || c.errorDetails,
          }
        : c;
    });
  }, [commands, liveCommands]);

  // Owner Dashboard 11 Required KPIs
  const kpis = useMemo(() => {
    const total = workstations.length;
    const inUse = workstations.filter((w) => w.lockState === 'UNLOCKED').length;
    const locked = workstations.filter((w) => w.lockState === 'LOCKED' || w.lockState === 'OFFLINE_LOCKED').length;
    const suspended = workstations.filter((w) => w.lockState === 'SUSPENDED').length;
    const offline = workstations.filter((w) => !w.online).length;
    const available = workstations.filter((w) => w.online && w.lockState === 'LOCKED').length;
    const currentSessions = sessions.filter((s) => s.status === 'ACTIVE' || s.status === 'PAUSED').length;

    const now = Date.now();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const completedPay = payments.filter((p) => p.status === 'COMPLETED');
    const todayRevenue = completedPay
      .filter((p) => (p.recordedAt || '').startsWith(todayPrefix))
      .reduce((a, p) => a + p.amount, 0);
    const weeklyRevenue = completedPay
      .filter((p) => now - Date.parse(p.recordedAt || '') <= 7 * 86400 * 1000)
      .reduce((a, p) => a + p.amount, 0);
    const monthlyRevenue = completedPay
      .filter((p) => now - Date.parse(p.recordedAt || '') <= 30 * 86400 * 1000)
      .reduce((a, p) => a + p.amount, 0);
    const utilisation = total > 0 ? Math.round((inUse / total) * 100) : 0;

    return {
      total,
      available,
      inUse,
      locked,
      suspended,
      offline,
      currentSessions,
      todayRevenue,
      weeklyRevenue,
      monthlyRevenue,
      utilisation,
    };
  }, [workstations, sessions, payments]);

  const sendSingleCommand = async (ws: Workstation, commandType: AdminCommandType, extra?: { deltaMinutes?: number }) => {
    setBusy(true);
    try {
      const payload = extra?.deltaMinutes ? { deltaSeconds: extra.deltaMinutes * 60 } : {};
      const resp = await backendApi.dispatchCommand({
        tenantId: tenant.id,
        workstationId: ws.id,
        workstationName: ws.name,
        deviceUid: ws.deviceUid,
        commandType,
        payload,
        workstationSuspended: ws.lockState === 'SUSPENDED',
        hasAuthorizedPaidSession: Boolean(ws.activeSessionId),
      });

      const wsUpdates: Partial<Workstation> = {};
      if (commandType === 'LOCK' || commandType === 'END_SESSION') {
        wsUpdates.lockState = 'LOCKED';
        wsUpdates.activeSessionId = '';
        wsUpdates.currentCustomerName = '';
        wsUpdates.remainingSeconds = 0;
        wsUpdates.paymentStatus = 'NONE';
      } else if (commandType === 'SUSPEND') {
        wsUpdates.lockState = 'SUSPENDED';
      } else if (commandType === 'REINSTATE') {
        wsUpdates.lockState = ws.activeSessionId ? 'UNLOCKED' : 'LOCKED';
      } else if (commandType === 'MAINTENANCE_MODE') {
        wsUpdates.lockState = 'MAINTENANCE';
      } else if (commandType === 'DISABLE_INTERNET') {
        wsUpdates.internetDisabled = true;
      } else if (commandType === 'RESTORE_INTERNET') {
        wsUpdates.internetDisabled = false;
      } else if (commandType === 'ADD_TIME' && extra?.deltaMinutes) {
        wsUpdates.remainingSeconds = (ws.remainingSeconds || 0) + extra.deltaMinutes * 60;
      } else if (commandType === 'DEDUCT_TIME' && extra?.deltaMinutes) {
        wsUpdates.remainingSeconds = Math.max(0, (ws.remainingSeconds || 0) - extra.deltaMinutes * 60);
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
          payloadSummary: extra?.deltaMinutes ? `${extra.deltaMinutes} min adjustment` : `${commandType} dispatched`,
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
      });

      await onRefresh();
      showBanner('ok', `${commandType} signed and dispatched to ${ws.name} (Status: ${resp.command.status}).`);
    } catch (err) {
      showBanner('err', err instanceof Error ? err.message : `Failed to dispatch ${commandType}.`);
    } finally {
      setBusy(false);
    }
  };

  const executeBulkAction = async (commandType: AdminCommandType, targetList: Workstation[]) => {
    if (targetList.length === 0) {
      showBanner('err', 'Select at least one workstation first.');
      return;
    }
    setBusy(true);
    try {
      const resp = await backendApi.dispatchBulkCommand({
        tenantId: tenant.id,
        commandType,
        targets: targetList.map((w) => ({
          workstationId: w.id,
          workstationName: w.name,
          deviceUid: w.deviceUid,
          suspended: w.lockState === 'SUSPENDED',
        })),
      });

      for (const cmd of resp.results) {
        const ws = targetList.find((w) => w.id === cmd.workstationId);
        if (!ws) continue;
        const wsUpdates: Partial<Workstation> =
          commandType === 'LOCK'
            ? { lockState: 'LOCKED', remainingSeconds: 0, activeSessionId: '', currentCustomerName: '', paymentStatus: 'NONE' }
            : commandType === 'SUSPEND'
              ? { lockState: 'SUSPENDED' }
              : commandType === 'REINSTATE'
                ? { lockState: 'LOCKED' }
                : {};

        await persistCommandAndWorkstationMutation({
          tenantId: tenant.id,
          workstation: ws,
          command: {
            commandId: cmd.commandId,
            commandType,
            status: cmd.status as WorkstationCommand['status'],
            nonce: cmd.nonce,
            signature: cmd.signature,
            expiresAt: cmd.expiresAt,
            payloadSummary: `Bulk ${commandType} (${targetList.length} PCs)`,
          },
          workstationUpdates: Object.keys(wsUpdates).length > 0 ? wsUpdates : undefined,
        });
      }

      setSelectedWsIds([]);
      await onRefresh();
      showBanner('ok', `Bulk ${commandType} dispatched to ${resp.results.length} workstation(s).`);
    } catch (err) {
      showBanner('err', err instanceof Error ? err.message : 'Bulk command denied.');
    } finally {
      setBusy(false);
    }
  };

  const visibleControlWorkstations = useMemo(
    () =>
      workstations.filter((w) => bulkBranchFilter === 'ALL' || w.branchId === bulkBranchFilter),
    [workstations, bulkBranchFilter]
  );

  return (
    <div className="flex min-h-[calc(100vh-56px)]">
      {/* Purple Sidebar */}
      <aside className="w-64 shrink-0 bg-[#3B0764] text-purple-100 border-r border-purple-800/80 flex flex-col">
        <div className="px-5 py-4 border-b border-purple-800/80">
          <p className="text-xs font-semibold text-green-300 truncate">Business Owner Portal</p>
          <p className="text-sm font-bold text-yellow-300 mt-0.5 truncate">{tenant.businessName}</p>
        </div>
        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5">
          {OWNER_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-green-500 text-purple-950 font-semibold shadow-xs'
                    : 'text-purple-100 hover:bg-purple-800/80 hover:text-yellow-300'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-purple-800/80">
          <button
            type="button"
            onClick={onOpenAttendant}
            className="w-full py-2 px-3 text-xs font-semibold text-purple-950 bg-green-400 hover:bg-green-300 rounded-lg transition-colors cursor-pointer"
          >
            Open Fast Attendant POS
          </button>
        </div>
      </aside>

      <main className="flex-1 min-w-0 p-6 lg:p-8 overflow-y-auto">
        <div className="max-w-7xl mx-auto space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-purple-200/80">
            <div>
              <p className="text-xs font-medium text-purple-700">
                {tenant.businessName} / {OWNER_NAV.find((n) => n.id === activeTab)?.label}
              </p>
              <h1 className="text-2xl font-bold text-purple-950 mt-1">
                {OWNER_NAV.find((n) => n.id === activeTab)?.label}
              </h1>
            </div>
            <button
              type="button"
              onClick={() => void onRefresh()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-purple-900 bg-white border border-purple-200 hover:bg-purple-50 rounded-lg cursor-pointer"
            >
              <RefreshCw className="w-4 h-4 text-green-600" />
              Sync Data
            </button>
          </div>

          {banner && (
            <div
              className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
                banner.kind === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <span>{banner.text}</span>
              <button type="button" onClick={() => setBanner(null)} className="text-xs underline">
                Dismiss
              </button>
            </div>
          )}

          {/* 1. OWNER DASHBOARD (11 Required KPIs) */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                  { label: 'Total Computers', value: kpis.total, sub: `Quota: ${tenant.workstationLimit} PCs` },
                  { label: 'Available Computers', value: kpis.available, sub: 'Online & ready for session' },
                  { label: 'Computers In Use', value: kpis.inUse, sub: `${kpis.currentSessions} active/paused sessions` },
                  { label: 'Computer Utilisation', value: `${kpis.utilisation}%`, sub: `${kpis.locked} locked · ${kpis.suspended} suspended · ${kpis.offline} offline` },
                  { label: "Today's Revenue", value: `${currency} ${kpis.todayRevenue.toLocaleString()}`, sub: 'Completed session receipts' },
                  { label: 'Weekly Revenue', value: `${currency} ${kpis.weeklyRevenue.toLocaleString()}`, sub: 'Trailing 7 days' },
                  { label: 'Monthly Revenue', value: `${currency} ${kpis.monthlyRevenue.toLocaleString()}`, sub: 'Trailing 30 days' },
                  { label: 'Locked / Offline Fleet', value: `${kpis.locked} / ${kpis.offline}`, sub: 'Enforced by Windows Agent' },
                ].map((c) => (
                  <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-5">
                    <p className="text-xs font-medium text-slate-500">{c.label}</p>
                    <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">{c.value}</p>
                    <p className="text-xs text-slate-500 mt-1">{c.sub}</p>
                  </div>
                ))}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900">Live Workstation Overview</h2>
                  <button
                    type="button"
                    onClick={() => setActiveTab('control')}
                    className="text-xs font-medium text-purple-700 hover:underline"
                  >
                    Open Computer Control Centre
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {workstations.map((ws) => {
                    const liveRem =
                      ws.lockState === 'UNLOCKED' && (ws.remainingSeconds || 0) > 0
                        ? Math.max(0, (ws.remainingSeconds || 0) - tickOffset)
                        : ws.remainingSeconds || 0;
                    return (
                      <div key={ws.id} className="border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
                        <div className="flex items-start justify-between">
                          <div>
                            <p className="font-semibold text-slate-900">
                              PC-{String(ws.computerNumber).padStart(2, '0')} · {ws.name}
                            </p>
                            <p className="text-xs font-mono text-slate-500">{ws.deviceUid}</p>
                          </div>
                          <span className={`text-xs font-semibold ${ws.online ? 'text-emerald-700' : 'text-slate-500'}`}>
                            {ws.online ? 'Online' : 'Offline'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-xs border-t border-slate-100 pt-2.5">
                          <div>
                            <p className="font-semibold text-slate-800">{ws.lockState}</p>
                            <p className="text-slate-500">{ws.currentCustomerName || 'No active customer'}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono text-base font-bold tabular-nums text-slate-900">
                              {formatTimer(liveRem)}
                            </p>
                            <p className="text-slate-500">{ws.paymentStatus || 'NONE'}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenAgentConsole(ws)}
                          className="w-full py-1.5 text-xs font-medium text-purple-800 bg-purple-50 hover:bg-purple-100 rounded-lg transition-colors"
                        >
                          Connect Live Agent Protocol Console
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* 2. AUTONOMOUS WORKSTATION INSTALLATION & DEVICE REGISTRY */}
          {activeTab === 'workstations' && (
            <div className="space-y-6">
              {/* Subscription Allowance & Autonomous Installer Banner */}
              <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-bold text-slate-900">
                      Autonomous Windows 10/11 Workstation Deployment
                    </h2>
                    <span className="text-xs font-mono font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded">
                      {tenant.status} · Sub: {tenant.subscriptionStatus}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600">
                    Generate time-limited installation codes, download the Windows 10/11 installer,
                    and enroll computers independently—zero Super Admin approval required per PC.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="text-right">
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">
                      Subscription Allowance
                    </p>
                    <p className="font-mono text-lg font-bold tabular-nums text-slate-900">
                      {activeWorkstationCount} / {tenant.workstationLimit} Active PCs
                    </p>
                    <p className="text-xs text-slate-500">{remainingQuota} slot(s) remaining</p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDownloadInstallerScript()}
                    className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-yellow-300 bg-purple-800 hover:bg-purple-900 rounded-lg cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    Download Windows 10/11 Installer (.ps1)
                  </button>
                </div>
              </div>

              {/* Autonomous Time-Limited Installation Codes */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Business-Specific Installation Codes
                      </h3>
                      <p className="text-xs text-slate-500">
                        Every code auto-binds enrolled PCs to your tenant ID &amp; selected branch.
                      </p>
                    </div>
                    <span className="text-xs font-mono text-slate-500">
                      {installCodes.filter((c) => c.status === 'ACTIVE').length} active
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Code &amp; Label</th>
                          <th className="px-4 py-2.5 font-semibold">Branch</th>
                          <th className="px-4 py-2.5 font-semibold">Usage / Expiry</th>
                          <th className="px-4 py-2.5 font-semibold">Status</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {installCodes.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                              No installation codes generated yet. Create a time-limited code to install the Windows agent on your PCs.
                            </td>
                          </tr>
                        ) : (
                          installCodes.map((ic) => (
                            <tr key={ic.id}>
                              <td className="px-4 py-3">
                                <p className="font-mono font-bold text-slate-900">{ic.code}</p>
                                <p className="text-slate-500">{ic.label}</p>
                              </td>
                              <td className="px-4 py-3 text-slate-700">
                                {ic.branchName || branches.find((b) => b.id === ic.branchId)?.name || ic.branchId}
                              </td>
                              <td className="px-4 py-3 font-mono text-slate-600">
                                <p>
                                  {ic.usedCount} / {ic.maxUses} PCs
                                </p>
                                <p className="text-[11px] text-slate-500">
                                  Exp: {ic.expiresAt.slice(0, 16).replace('T', ' ')}
                                </p>
                              </td>
                              <td className="px-4 py-3">
                                <span
                                  className={`font-semibold ${
                                    ic.status === 'ACTIVE'
                                      ? 'text-emerald-700'
                                      : ic.status === 'REVOKED'
                                        ? 'text-red-700'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {ic.status}
                                </span>
                              </td>
                              <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    void navigator.clipboard?.writeText(ic.code);
                                    showBanner('ok', `Copied installation code ${ic.code}.`);
                                  }}
                                  className="px-2 py-1 font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                                >
                                  Copy
                                </button>
                                {ic.status === 'ACTIVE' && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleDownloadInstallerScript(ic.code, ic.branchName)
                                      }
                                      className="px-2 py-1 font-medium text-purple-800 bg-purple-50 hover:bg-purple-100 rounded"
                                    >
                                      Installer .ps1
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={async () => {
                                        setBusy(true);
                                        try {
                                          await revokeWorkstationInstallCode(tenant.id, ic.id);
                                          await onRefresh();
                                          showBanner('ok', `Revoked installation code ${ic.code}.`);
                                        } catch (err) {
                                          showBanner('err', err instanceof Error ? err.message : 'Revocation failed.');
                                        } finally {
                                          setBusy(false);
                                        }
                                      }}
                                      className="px-2 py-1 font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded"
                                    >
                                      Revoke
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setBusy(true);
                    try {
                      const res = await generateWorkstationInstallCode(tenant.id, {
                        branchId: newCodeForm.branchId || branches[0]?.id || '',
                        label: newCodeForm.label.trim() || 'Branch Rollout',
                        expiresInHours: Number(newCodeForm.expiresInHours),
                        maxUses: Number(newCodeForm.maxUses),
                      });
                      await onRefresh();
                      showBanner(
                        'ok',
                        `Generated code ${res.code.code} (up to ${res.code.maxUses} PCs, expires ${res.code.expiresAt.slice(0, 16).replace('T', ' ')}).`
                      );
                    } catch (err) {
                      showBanner('err', err instanceof Error ? err.message : 'Unable to generate code.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3.5 h-fit"
                >
                  <h3 className="text-sm font-semibold text-slate-900">
                    Generate Installation Code
                  </h3>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Target Branch</label>
                    <select
                      value={newCodeForm.branchId || branches[0]?.id || ''}
                      onChange={(e) => setNewCodeForm({ ...newCodeForm, branchId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Deployment Label</label>
                    <input
                      required
                      value={newCodeForm.label}
                      onChange={(e) => setNewCodeForm({ ...newCodeForm, label: e.target.value })}
                      placeholder="e.g. CBD Wing B Batch"
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Expires In</label>
                      <select
                        value={newCodeForm.expiresInHours}
                        onChange={(e) => setNewCodeForm({ ...newCodeForm, expiresInHours: Number(e.target.value) })}
                        className="w-full px-2.5 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                      >
                        <option value={1}>1 Hour</option>
                        <option value={12}>12 Hours</option>
                        <option value={24}>24 Hours</option>
                        <option value={72}>3 Days</option>
                        <option value={168}>7 Days</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Max PCs</label>
                      <input
                        type="number"
                        min={1}
                        max={Math.max(1, remainingQuota)}
                        value={newCodeForm.maxUses}
                        onChange={(e) => setNewCodeForm({ ...newCodeForm, maxUses: Number(e.target.value) })}
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={busy || remainingQuota <= 0}
                    className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 disabled:opacity-50 rounded-lg"
                  >
                    {remainingQuota <= 0 ? 'Subscription PC Limit Reached' : 'Generate Time-Limited Code'}
                  </button>
                </form>
              </div>

              {/* Registered Workstations Progress, Rename, Activate/Deactivate & Lock Test */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Registered Workstations &amp; Agent Status
                    </h3>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                        <tr>
                          <th className="px-4 py-3 font-semibold">Computer &amp; Registration</th>
                          <th className="px-4 py-3 font-semibold">Device Identity</th>
                          <th className="px-4 py-3 font-semibold text-right">Autonomous Controls</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {workstations.map((ws) => {
                          const isActive = ws.active !== false && ws.registrationStatus !== 'DEACTIVATED';
                          const isEditing = editingWsId === ws.id;
                          return (
                            <tr key={ws.id} className={!isActive ? 'bg-slate-50/80 opacity-75' : ''}>
                              <td className="px-4 py-3">
                                {isEditing ? (
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <input
                                      type="number"
                                      min={1}
                                      value={editWsDraft.computerNumber}
                                      onChange={(e) =>
                                        setEditWsDraft({ ...editWsDraft, computerNumber: Number(e.target.value) })
                                      }
                                      className="w-16 px-2 py-1 text-xs font-mono border border-slate-300 rounded"
                                    />
                                    <input
                                      value={editWsDraft.name}
                                      onChange={(e) =>
                                        setEditWsDraft({ ...editWsDraft, name: e.target.value })
                                      }
                                      className="w-32 px-2 py-1 text-xs border border-slate-300 rounded"
                                    />
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={async () => {
                                        setBusy(true);
                                        try {
                                          await updateTenantWorkstation(tenant.id, ws.id, {
                                            name: editWsDraft.name.trim(),
                                            computerNumber: Number(editWsDraft.computerNumber),
                                            branchId: editWsDraft.branchId || ws.branchId,
                                          });
                                          setEditingWsId(null);
                                          await onRefresh();
                                          showBanner('ok', `Updated ${editWsDraft.name} (#${editWsDraft.computerNumber}).`);
                                        } catch (err) {
                                          showBanner('err', err instanceof Error ? err.message : 'Rename failed.');
                                        } finally {
                                          setBusy(false);
                                        }
                                      }}
                                      className="px-2 py-1 text-xs font-medium text-white bg-green-600 rounded"
                                    >
                                      Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingWsId(null)}
                                      className="px-2 py-1 text-xs text-slate-600 hover:underline"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <>
                                    <p className="font-semibold text-slate-900">
                                      #{ws.computerNumber} {ws.name}
                                    </p>
                                    <p className="text-xs text-slate-500">
                                      {ws.registrationStatus || (ws.online ? 'ACTIVE' : 'PENDING_AGENT')} ·{' '}
                                      {ws.lockState} · {ws.online ? 'Online' : 'Offline'}
                                    </p>
                                  </>
                                )}
                              </td>
                              <td className="px-4 py-3">
                                <p className="font-mono text-xs text-slate-700">{ws.deviceUid}</p>
                                <p className="text-[11px] text-slate-500">
                                  {ws.osVersion} · v{ws.agentVersion}
                                </p>
                              </td>
                              <td className="px-4 py-3 text-right space-x-1.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingWsId(ws.id);
                                    setEditWsDraft({
                                      name: ws.name,
                                      computerNumber: ws.computerNumber,
                                      branchId: ws.branchId,
                                    });
                                  }}
                                  className="px-2 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded"
                                >
                                  Rename
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await updateTenantWorkstation(tenant.id, ws.id, { active: !isActive });
                                      await onRefresh();
                                      showBanner(
                                        'ok',
                                        `${ws.name} ${!isActive ? 'activated' : 'deactivated'} successfully.`
                                      );
                                    } catch (err) {
                                      showBanner('err', err instanceof Error ? err.message : 'Status update failed.');
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className={`px-2 py-1 text-xs font-medium rounded ${
                                    isActive
                                      ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                                      : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100'
                                  }`}
                                >
                                  {isActive ? 'Deactivate' : 'Activate'}
                                </button>
                                {isActive && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void sendSingleCommand(ws, 'LOCK')}
                                      className="px-2 py-1 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded"
                                    >
                                      Test Lock
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void sendSingleCommand(ws, 'MAINTENANCE_MODE')}
                                      className="px-2 py-1 text-xs font-medium text-purple-800 bg-purple-50 hover:bg-purple-100 rounded"
                                    >
                                      Test Unlock
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        try {
                                          const res = await backendApi.provisionWindowsAgent({
                                            tenantId: tenant.id,
                                            branchId: ws.branchId,
                                            workstationId: ws.id,
                                            deviceUid: ws.deviceUid,
                                            computerNumber: ws.computerNumber,
                                            businessName: tenant.businessName,
                                          });
                                          setProvisionBundle(res.enrollmentConfig);
                                        } catch (err) {
                                          showBanner('err', err instanceof Error ? err.message : 'Provisioning failed.');
                                        }
                                      }}
                                      className="px-2 py-1 text-xs font-medium text-purple-700 hover:bg-purple-50 rounded"
                                    >
                                      JSON
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => onOpenAgentConsole(ws)}
                                      className="px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded"
                                    >
                                      Agent WS
                                    </button>
                                  </>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newWs.name.trim() || !newWs.deviceUid.trim()) return;
                    if (remainingQuota <= 0) {
                      showBanner('err', `Workstation quota reached (${tenant.workstationLimit} active PCs). Deactivate a PC or upgrade your plan.`);
                      return;
                    }
                    setBusy(true);
                    try {
                      await createTenantWorkstation(tenant.id, {
                        branchId: newWs.branchId || branches[0]?.id || 'br_main',
                        computerNumber: Number(newWs.computerNumber),
                        name: newWs.name.trim(),
                        deviceUid: newWs.deviceUid.trim().replace(/[^a-zA-Z0-9_-]/g, '-'),
                        osVersion: newWs.osVersion,
                        agentVersion: '1.4.2-win',
                        online: false,
                        lockState: 'LOCKED',
                        remainingSeconds: 0,
                        paymentStatus: 'NONE',
                      });
                      setNewWs({
                        branchId: branches[0]?.id || '',
                        computerNumber: workstations.length + 2,
                        name: '',
                        deviceUid: '',
                        osVersion: 'Windows 11 Pro 23H2',
                      });
                      await onRefresh();
                      showBanner('ok', 'Windows workstation registered. Download Enrollment JSON or use an Install Code.');
                    } catch (err) {
                      showBanner('err', err instanceof Error ? err.message : 'Registration failed.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
                >
                  <h3 className="text-base font-semibold text-slate-900">Manual PC Pre-Registration</h3>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Branch</label>
                    <select
                      value={newWs.branchId || branches[0]?.id || ''}
                      onChange={(e) => setNewWs({ ...newWs, branchId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">PC #</label>
                      <input
                        type="number"
                        min={1}
                        value={newWs.computerNumber}
                        onChange={(e) => setNewWs({ ...newWs, computerNumber: Number(e.target.value) })}
                        className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                      />
                    </div>
                    <div className="col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
                      <input
                        required
                        value={newWs.name}
                        onChange={(e) => setNewWs({ ...newWs, name: e.target.value })}
                        placeholder="PC-07 Gaming Bay"
                        className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Unique Device UID</label>
                    <input
                      required
                      value={newWs.deviceUid}
                      onChange={(e) => setNewWs({ ...newWs, deviceUid: e.target.value })}
                      placeholder="WIN11-SAV-PC07"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Windows Edition</label>
                    <select
                      value={newWs.osVersion}
                      onChange={(e) => setNewWs({ ...newWs, osVersion: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="Windows 11 Pro 23H2">Windows 11 Pro 23H2</option>
                      <option value="Windows 11 Enterprise">Windows 11 Enterprise</option>
                      <option value="Windows 10 Pro 22H2">Windows 10 Pro 22H2</option>
                      <option value="Windows 10 Home 22H2">Windows 10 Home 22H2</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={busy || remainingQuota <= 0}
                    className="w-full py-2.5 text-sm font-medium text-white bg-green-600 hover:bg-green-500 disabled:opacity-50 rounded-lg"
                  >
                    Register Workstation
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* 3. COMPUTER CONTROL CENTRE (16 COMMANDS + BULK CONTROL + 7-STATUS QUEUE) */}
          {activeTab === 'control' && (
            <div className="space-y-6">
              {/* Bulk Control Toolbar */}
              <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={bulkBranchFilter}
                      onChange={(e) => setBulkBranchFilter(e.target.value)}
                      className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
                    >
                      <option value="ALL">Scope: All Business Branches</option>
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>Branch: {b.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setSelectedWsIds(visibleControlWorkstations.map((w) => w.id))}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                    >
                      Select Visible ({visibleControlWorkstations.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedWsIds([])}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                    >
                      Clear ({selectedWsIds.length})
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    Bulk unlock is disabled by security policy: every unlock requires individual paid session authorisation.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={busy || selectedWsIds.length === 0}
                    onClick={() =>
                      executeBulkAction('LOCK', workstations.filter((w) => selectedWsIds.includes(w.id)))
                    }
                    className="px-3 py-1.5 text-xs font-medium text-yellow-300 bg-purple-800 hover:bg-purple-900 disabled:opacity-40 rounded-lg"
                  >
                    Lock Selected
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => executeBulkAction('LOCK', visibleControlWorkstations)}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
                  >
                    Lock All in Scope
                  </button>
                  <button
                    type="button"
                    disabled={busy || selectedWsIds.length === 0}
                    onClick={() =>
                      executeBulkAction('SUSPEND', workstations.filter((w) => selectedWsIds.includes(w.id)))
                    }
                    className="px-3 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 hover:bg-amber-100 disabled:opacity-40 rounded-lg"
                  >
                    Suspend Selected
                  </button>
                  <button
                    type="button"
                    disabled={busy || selectedWsIds.length === 0}
                    onClick={() =>
                      executeBulkAction('REINSTATE', workstations.filter((w) => selectedWsIds.includes(w.id)))
                    }
                    className="px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 rounded-lg"
                  >
                    Reinstate Selected
                  </button>
                  <button
                    type="button"
                    disabled={busy || selectedWsIds.length === 0}
                    onClick={() =>
                      executeBulkAction('RESTART', workstations.filter((w) => selectedWsIds.includes(w.id)))
                    }
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-40 rounded-lg"
                  >
                    Restart Selected
                  </button>
                  <button
                    type="button"
                    disabled={busy || selectedWsIds.length === 0}
                    onClick={() =>
                      executeBulkAction('SHUTDOWN', workstations.filter((w) => selectedWsIds.includes(w.id)))
                    }
                    className="px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-40 rounded-lg"
                  >
                    Shut Down Selected
                  </button>
                </div>
              </div>

              {/* Per-Workstation Remote Command Cards */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {visibleControlWorkstations.map((ws) => {
                  const selected = selectedWsIds.includes(ws.id);
                  const liveRem =
                    ws.lockState === 'UNLOCKED' && (ws.remainingSeconds || 0) > 0
                      ? Math.max(0, (ws.remainingSeconds || 0) - tickOffset)
                      : ws.remainingSeconds || 0;

                  return (
                    <div
                      key={ws.id}
                      className={`bg-white border rounded-xl p-5 space-y-4 ${
                        selected ? 'border-purple-600 ring-1 ring-purple-600/30' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selected}
                            onChange={(e) =>
                              setSelectedWsIds(
                                e.target.checked
                                  ? [...selectedWsIds, ws.id]
                                  : selectedWsIds.filter((id) => id !== ws.id)
                              )
                            }
                            className="mt-1 rounded border-slate-300 text-purple-700"
                          />
                          <div>
                            <p className="font-semibold text-slate-900">
                              PC-{String(ws.computerNumber).padStart(2, '0')} · {ws.name}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              {ws.deviceUid} · {ws.online ? 'Online' : 'Offline'} · {ws.lockState}
                            </p>
                          </div>
                        </label>
                        <div className="text-right">
                          <p className="font-mono text-lg font-bold tabular-nums text-slate-900">
                            {formatTimer(liveRem)}
                          </p>
                          <p className="text-xs text-slate-500">{ws.currentCustomerName || 'Idle'}</p>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'LOCK')} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">Lock</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'ADD_TIME', { deltaMinutes: 15 })} className="px-2.5 py-1 text-xs font-medium bg-purple-50 hover:bg-purple-100 text-purple-800 rounded">+15m</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'DEDUCT_TIME', { deltaMinutes: 10 })} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">-10m</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'PAUSE_TIMER')} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">Pause</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'RESUME_TIMER')} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">Resume</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, ws.lockState === 'SUSPENDED' ? 'REINSTATE' : 'SUSPEND')} className="px-2.5 py-1 text-xs font-medium bg-amber-50 hover:bg-amber-100 text-amber-800 rounded">{ws.lockState === 'SUSPENDED' ? 'Reinstate' : 'Suspend'}</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, ws.internetDisabled ? 'RESTORE_INTERNET' : 'DISABLE_INTERNET')} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">{ws.internetDisabled ? 'Restore Web' : 'Block Web'}</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'MAINTENANCE_MODE')} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">Maintenance</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'RESTART')} className="px-2.5 py-1 text-xs font-medium bg-slate-100 hover:bg-slate-200 text-slate-800 rounded">Restart</button>
                        <button type="button" disabled={busy} onClick={() => sendSingleCommand(ws, 'SHUTDOWN')} className="px-2.5 py-1 text-xs font-medium bg-red-50 hover:bg-red-100 text-red-700 rounded">Shutdown</button>
                        <button type="button" onClick={() => onOpenAgentConsole(ws)} className="px-2.5 py-1 text-xs font-medium text-purple-700 underline ml-auto">Agent Console</button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Real-Time 7-Status Command Execution Ledger */}
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Command Delivery & Execution Ledger (Sent vs Acknowledged vs Succeeded)
                  </h3>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">{mergedCommands.length} commands</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Command ID</th>
                        <th className="px-4 py-2.5 font-semibold">Workstation</th>
                        <th className="px-4 py-2.5 font-semibold">Command</th>
                        <th className="px-4 py-2.5 font-semibold">Execution Status</th>
                        <th className="px-4 py-2.5 font-semibold">Operator</th>
                        <th className="px-4 py-2.5 font-semibold">Created / ACK</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 font-mono">
                      {mergedCommands.slice(0, 25).map((cmd) => (
                        <tr key={cmd.id}>
                          <td className="px-4 py-2.5 text-slate-700">{cmd.commandId}</td>
                          <td className="px-4 py-2.5 font-sans text-slate-900">{cmd.workstationName || cmd.deviceUid}</td>
                          <td className="px-4 py-2.5 font-semibold text-slate-900">{cmd.commandType}</td>
                          <td className="px-4 py-2.5">
                            <span
                              className={`font-semibold ${
                                cmd.status === 'Succeeded'
                                  ? 'text-emerald-700'
                                  : cmd.status === 'Failed' || cmd.status === 'Expired'
                                    ? 'text-red-700'
                                    : cmd.status === 'Delivered' || cmd.status === 'Acknowledged' || cmd.status === 'Executing'
                                      ? 'text-purple-700'
                                      : 'text-amber-700'
                              }`}
                            >
                              {cmd.status}
                            </span>
                            {cmd.errorDetails && <p className="text-red-600 font-sans mt-0.5">{cmd.errorDetails}</p>}
                          </td>
                          <td className="px-4 py-2.5 font-sans text-slate-600">{cmd.requestedByName}</td>
                          <td className="px-4 py-2.5 text-slate-500">
                            {(cmd.createdAt || '').slice(11, 19)} {cmd.acknowledgedAt ? `→ ACK ${cmd.acknowledgedAt.slice(11, 19)}` : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 4. SESSIONS */}
          {activeTab === 'sessions' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Workstation</th>
                    <th className="px-4 py-3 font-semibold">Customer</th>
                    <th className="px-4 py-3 font-semibold">Package & Payment</th>
                    <th className="px-4 py-3 font-semibold text-right">Charge</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3 font-medium text-slate-900">{s.workstationName}</td>
                      <td className="px-4 py-3 text-slate-700">{s.customerName || 'Walk-in Customer'}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {s.packageName || `${s.allocatedMinutes}m`} · {s.paymentMethod} ({s.paymentReference || 'N/A'})
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">
                        {currency} {s.amountCharged.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-slate-800">{s.status}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* 5. CUSTOMERS */}
          {activeTab === 'customers' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Customer & Membership</th>
                      <th className="px-4 py-3 font-semibold text-right">Prepaid Wallet</th>
                      <th className="px-4 py-3 font-semibold text-right">Outstanding</th>
                      <th className="px-4 py-3 font-semibold text-right">Top Up</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {customers.map((c) => (
                      <tr key={c.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{c.fullName}</p>
                          <p className="text-xs font-mono text-slate-500">{c.membershipCode || 'Member'} · {c.phone}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                          {currency} {c.prepaidBalance.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-700">
                          {currency} {c.outstandingBalance.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              await topUpCustomerBalance(tenant.id, c, 200, currency, 'MPESA', `TOPUP-${Date.now().toString(36).toUpperCase()}`);
                              await onRefresh();
                              showBanner('ok', `Added ${currency} 200 prepaid credit to ${c.fullName}.`);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-purple-700 hover:bg-purple-50 rounded"
                          >
                            +{currency} 200
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newCustomer.fullName.trim()) return;
                  await createCustomerRecord(tenant.id, {
                    fullName: newCustomer.fullName.trim(),
                    phone: newCustomer.phone.trim(),
                    membershipCode: newCustomer.membershipCode.trim() || `MEM-${Date.now().toString(36).toUpperCase().slice(-4)}`,
                    prepaidBalance: Number(newCustomer.prepaidBalance),
                    outstandingBalance: 0,
                    totalSessions: 0,
                    status: 'ACTIVE',
                  });
                  setNewCustomer({ fullName: '', phone: '', membershipCode: '', prepaidBalance: 0 });
                  await onRefresh();
                  showBanner('ok', 'Customer registered in tenant directory.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
              >
                <h3 className="text-base font-semibold text-slate-900">Register Customer</h3>
                <input required placeholder="Full name" value={newCustomer.fullName} onChange={(e) => setNewCustomer({ ...newCustomer, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <input placeholder="Phone (+254...)" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <input type="number" min={0} placeholder="Initial Prepaid Deposit" value={newCustomer.prepaidBalance} onChange={(e) => setNewCustomer({ ...newCustomer, prepaidBalance: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                <button type="submit" className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg">Save Customer</button>
              </form>
            </div>
          )}

          {/* 6. ATTENDANTS & GRANULAR PERMISSIONS */}
          {activeTab === 'attendants' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-200">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Attendant &amp; Branch Manager Accounts
                  </h3>
                  <p className="text-xs text-slate-500">
                    Authorised attendants operate workstations and customer sessions independently without Super Admin involvement.
                  </p>
                </div>
                <div className="divide-y divide-slate-200">
                  {staff.map((st) => {
                    const perms = st.permissions ?? DEFAULT_STAFF_PERMS;
                    const isEditable = st.role === 'ATTENDANT' || st.role === 'BRANCH_MANAGER';
                    const permDefs: Array<{ key: keyof AttendantPermissions; label: string }> = [
                      { key: 'canStartSession', label: 'Start Sessions' },
                      { key: 'canExtendSession', label: 'Add/Deduct Time' },
                      { key: 'canPauseResume', label: 'Pause/Resume' },
                      { key: 'canEndSession', label: 'End Sessions' },
                      { key: 'canLockUnlock', label: 'Lock/Unlock' },
                      { key: 'canManageCustomers', label: 'Customers' },
                      { key: 'canRestartPc', label: 'Restart PC' },
                    ];

                    return (
                      <div key={st.id} className="p-4 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-semibold text-slate-900 text-sm">{st.displayName}</p>
                            <p className="text-xs text-slate-500">
                              {st.email} · <span className="font-mono">{st.role}</span>
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-xs font-semibold ${
                                st.status === 'ACTIVE' ? 'text-emerald-700' : 'text-red-700'
                              }`}
                            >
                              {st.status}
                            </span>
                            {isEditable && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  try {
                                    const nextStatus = st.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                                    await updateStaffMember(tenant.id, st.id, { status: nextStatus });
                                    await onRefresh();
                                    showBanner('ok', `${st.displayName} is now ${nextStatus}.`);
                                  } catch (err) {
                                    showBanner('err', err instanceof Error ? err.message : 'Status update failed.');
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="px-2.5 py-1 text-xs font-medium border border-slate-200 rounded-md hover:bg-slate-50"
                              >
                                {st.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                              </button>
                            )}
                          </div>
                        </div>
                        {isEditable && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {permDefs.map((pd) => {
                              const enabled = Boolean(perms[pd.key]);
                              return (
                                <button
                                  key={pd.key}
                                  type="button"
                                  disabled={busy}
                                  onClick={async () => {
                                    setBusy(true);
                                    try {
                                      await updateStaffMember(tenant.id, st.id, {
                                        permissions: { ...perms, [pd.key]: !enabled },
                                      });
                                      await onRefresh();
                                    } catch (err) {
                                      showBanner('err', err instanceof Error ? err.message : 'Permission update failed.');
                                    } finally {
                                      setBusy(false);
                                    }
                                  }}
                                  className={`px-2 py-1 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                                    enabled
                                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                      : 'bg-slate-50 border-slate-200 text-slate-400 line-through'
                                  }`}
                                >
                                  {pd.label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newStaff.displayName.trim() || !newStaff.email.trim()) return;
                  setBusy(true);
                  try {
                    await createStaffMember(tenant.id, {
                      displayName: newStaff.displayName.trim(),
                      email: newStaff.email.trim(),
                      password: newStaff.password.trim(),
                      role: newStaff.role,
                      branchId: newStaff.branchId || branches[0]?.id || '',
                      permissions: newStaff.permissions,
                    });
                    setNewStaff({
                      displayName: '',
                      email: '',
                      password: '',
                      role: 'ATTENDANT',
                      branchId: branches[0]?.id || '',
                      permissions: { ...DEFAULT_STAFF_PERMS },
                    });
                    await onRefresh();
                    showBanner('ok', 'Staff account created with autonomous login credentials and assigned permissions.');
                  } catch (err) {
                    showBanner('err', err instanceof Error ? err.message : 'Unable to create staff account.');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
              >
                <h3 className="text-base font-semibold text-slate-900">Create Attendant / Manager</h3>
                <input
                  required
                  placeholder="Full Name"
                  value={newStaff.displayName}
                  onChange={(e) => setNewStaff({ ...newStaff, displayName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <input
                  required
                  type="email"
                  placeholder="Work Email"
                  value={newStaff.email}
                  onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <input
                  required
                  type="password"
                  minLength={8}
                  placeholder="Login Password (min 8 chars)"
                  value={newStaff.password}
                  onChange={(e) => setNewStaff({ ...newStaff, password: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={newStaff.role}
                    onChange={(e) =>
                      setNewStaff({
                        ...newStaff,
                        role: e.target.value as 'ATTENDANT' | 'BRANCH_MANAGER',
                      })
                    }
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="ATTENDANT">Attendant</option>
                    <option value="BRANCH_MANAGER">Branch Manager</option>
                  </select>
                  <select
                    value={newStaff.branchId || branches[0]?.id || ''}
                    onChange={(e) => setNewStaff({ ...newStaff, branchId: e.target.value })}
                    className="w-full px-2.5 py-2 text-xs border border-slate-200 rounded-lg bg-white"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5 pt-1 border-t border-slate-100">
                  <p className="text-xs font-semibold text-slate-700">Assigned Permissions</p>
                  <div className="grid grid-cols-2 gap-1.5 text-xs text-slate-700">
                    {(
                      [
                        ['canStartSession', 'Start Paid Sessions'],
                        ['canExtendSession', 'Add / Deduct Time'],
                        ['canPauseResume', 'Pause / Resume'],
                        ['canEndSession', 'End Sessions'],
                        ['canLockUnlock', 'Lock / Unlock PCs'],
                        ['canManageCustomers', 'Manage Customers'],
                        ['canRestartPc', 'Restart PCs'],
                      ] as Array<[keyof AttendantPermissions, string]>
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newStaff.permissions[key]}
                          onChange={(e) =>
                            setNewStaff({
                              ...newStaff,
                              permissions: { ...newStaff.permissions, [key]: e.target.checked },
                            })
                          }
                          className="rounded border-slate-300 text-purple-700"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 disabled:opacity-50 rounded-lg"
                >
                  Create Staff Account
                </button>
              </form>
            </div>
          )}

          {/* 7. PRICING & PACKAGES */}
          {activeTab === 'pricing' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Package</th>
                      <th className="px-4 py-3 font-semibold">Billing Mode & Band</th>
                      <th className="px-4 py-3 font-semibold text-right">Duration</th>
                      <th className="px-4 py-3 font-semibold text-right">Rate ({currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {packages.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3 font-semibold text-slate-900">{p.name}</td>
                        <td className="px-4 py-3 text-xs text-slate-600">{p.billingType} · {p.timeBand || 'ALL_DAY'} · {p.graceMinutes ?? 2}m grace</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{p.durationMinutes} min</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold">{p.price.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newPkg.name.trim()) return;
                  await createPricingPackage(tenant.id, { ...newPkg, active: true });
                  setNewPkg({ name: '', billingType: 'FIXED_PACKAGE', durationMinutes: 60, price: 100, graceMinutes: 3, timeBand: 'ALL_DAY' });
                  await onRefresh();
                  showBanner('ok', 'Pricing package created.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
              >
                <h3 className="text-base font-semibold text-slate-900">Create Pricing Package</h3>
                <input required placeholder="Package Name" value={newPkg.name} onChange={(e) => setNewPkg({ ...newPkg, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <select value={newPkg.billingType} onChange={(e) => setNewPkg({ ...newPkg, billingType: e.target.value as PricingPackage['billingType'] })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                  <option value="FIXED_PACKAGE">Fixed Duration Package</option>
                  <option value="PER_HOUR">Per-Hour Rate</option>
                  <option value="PER_MINUTE">Per-Minute Rate</option>
                  <option value="PROMOTIONAL">Promotional Package</option>
                  <option value="COMPLIMENTARY">Complimentary Session</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <input type="number" min={1} placeholder="Minutes" value={newPkg.durationMinutes} onChange={(e) => setNewPkg({ ...newPkg, durationMinutes: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                  <input type="number" min={0} placeholder={`Price (${currency})`} value={newPkg.price} onChange={(e) => setNewPkg({ ...newPkg, price: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                </div>
                <select value={newPkg.timeBand} onChange={(e) => setNewPkg({ ...newPkg, timeBand: e.target.value as NonNullable<PricingPackage['timeBand']> })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                  <option value="ALL_DAY">All Day</option>
                  <option value="PEAK">Peak Hours</option>
                  <option value="OFF_PEAK">Off-Peak</option>
                  <option value="NIGHT_OWL">Night Owl</option>
                </select>
                <button type="submit" className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg">Save Package</button>
              </form>
            </div>
          )}

          {/* 8. PAYMENTS & RECONCILIATION */}
          {activeTab === 'payments' && (
            <div className="space-y-4">
              <div className="bg-purple-950 text-yellow-100 border border-purple-800 rounded-xl p-4 text-xs flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong className="text-white">Payment Architecture:</strong> Standalone Ledger Active (Cash, M-PESA, Paybill, Till, Prepaid). Pluggable <code className="font-mono text-green-300">IPaymentGateway</code> & <code className="font-mono text-green-300">IGadsaPosConnector</code> interfaces ready for M-PESA Daraja & GADSA POS when configured via server env vars.
                </span>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Date / Time</th>
                      <th className="px-4 py-3 font-semibold">Scope & Customer</th>
                      <th className="px-4 py-3 font-semibold">Method & Reference</th>
                      <th className="px-4 py-3 font-semibold text-right">Amount</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {payments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">{(p.recordedAt || '').slice(0, 19).replace('T', ' ')}</td>
                        <td className="px-4 py-3 text-slate-800">{p.scope} · {p.customerName || 'Walk-in'}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">{p.method} · {p.reference}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {p.currency} {p.amount.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-emerald-700">{p.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 9. REPORTS & BI (18 REPORTS + 8 ANALYTICS + 7 FILTERS + CSV/EXCEL/PDF) */}
          {activeTab === 'reports' && (
            <ReportsAndBIModule
              tenant={tenant}
              branches={branches}
              workstations={workstations}
              sessions={sessions}
              payments={payments}
              expenses={expenses}
              customers={customers}
              commands={mergedCommands}
              auditLogs={auditLogs}
            />
          )}

          {/* 10. EXPENSES */}
          {activeTab === 'expenses' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Category & Description</th>
                      <th className="px-4 py-3 font-semibold text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {expenses.map((ex) => (
                      <tr key={ex.id}>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">{ex.incurredDate}</td>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{ex.category}</p>
                          <p className="text-xs text-slate-500">{ex.description}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {currency} {ex.amount.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newExpense.description.trim() || newExpense.amount <= 0) return;
                  await createExpenseRecord(tenant.id, { ...newExpense, recordedBy: tenant.ownerName });
                  setNewExpense({ category: 'INTERNET', description: '', amount: 0, paymentMethod: 'MPESA', incurredDate: new Date().toISOString().slice(0, 10) });
                  await onRefresh();
                  showBanner('ok', 'Operating expense recorded and reflected in P&L reports.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
              >
                <h3 className="text-base font-semibold text-slate-900">Record Operating Expense</h3>
                <select value={newExpense.category} onChange={(e) => setNewExpense({ ...newExpense, category: e.target.value as ExpenseRecord['category'] })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white">
                  {['INTERNET', 'ELECTRICITY', 'RENT', 'MAINTENANCE', 'SALARIES', 'SOFTWARE', 'OTHER'].map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
                <input required placeholder="Expense description" value={newExpense.description} onChange={(e) => setNewExpense({ ...newExpense, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <input required type="number" min={1} placeholder={`Amount (${currency})`} value={newExpense.amount || ''} onChange={(e) => setNewExpense({ ...newExpense, amount: Number(e.target.value) })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                <input type="date" value={newExpense.incurredDate} onChange={(e) => setNewExpense({ ...newExpense, incurredDate: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <button type="submit" className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg">Record Expense</button>
              </form>
            </div>
          )}

          {/* 11. BRANCHES */}
          {activeTab === 'branches' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Branch</th>
                      <th className="px-4 py-3 font-semibold">Manager</th>
                      <th className="px-4 py-3 font-semibold text-right">Capacity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {branches.map((b) => (
                      <tr key={b.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{b.name}</p>
                          <p className="text-xs font-mono text-slate-500">{b.code} · {b.address}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{b.managerName}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{b.workstationCapacity} PCs</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (branches.length >= tenant.branchLimit) {
                    showBanner('err', `Branch quota reached (${tenant.branchLimit}). Contact Gadsa Systems to upgrade.`);
                    return;
                  }
                  await createTenantBranch(tenant.id, { ...newBranch, status: 'ACTIVE' });
                  setNewBranch({ name: '', code: '', address: '', managerName: '', workstationCapacity: 20 });
                  await onRefresh();
                  showBanner('ok', 'Branch created.');
                }}
                className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit"
              >
                <h3 className="text-base font-semibold text-slate-900">Add Branch</h3>
                <input required placeholder="Branch Name" value={newBranch.name} onChange={(e) => setNewBranch({ ...newBranch, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <input required placeholder="Code (e.g. KSM-01)" value={newBranch.code} onChange={(e) => setNewBranch({ ...newBranch, code: e.target.value })} className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg" />
                <input placeholder="Address" value={newBranch.address} onChange={(e) => setNewBranch({ ...newBranch, address: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <input placeholder="Branch Manager" value={newBranch.managerName} onChange={(e) => setNewBranch({ ...newBranch, managerName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                <button type="submit" className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg">Create Branch</button>
              </form>
            </div>
          )}

          {/* 12. APPLICATION & WORKSTATION SECURITY RESTRICTIONS */}
          {activeTab === 'restrictions' && (
            <SecurityPolicyModule
              tenant={tenant}
              branches={branches}
              workstations={workstations}
              policies={policies}
              onRefresh={onRefresh}
              onBanner={showBanner}
            />
          )}

          {/* 13. NOTIFICATIONS */}
          {activeTab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {notifications.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No tenant alerts at this time.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="p-4 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{n.title}</p>
                      <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                    </div>
                    {!n.read && (
                      <button
                        type="button"
                        onClick={async () => {
                          await markNotificationRead(n.id);
                          await onRefresh();
                        }}
                        className="text-xs font-medium text-purple-700 hover:underline"
                      >
                        Mark Read
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* 14. SUBSCRIPTION */}
          {activeTab === 'subscription' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Active Gadsa Systems SaaS Subscription</h2>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div><p className="text-xs text-slate-500">Current Plan</p><p className="font-semibold text-slate-900">{tenant.planName}</p></div>
                <div><p className="text-xs text-slate-500">Subscription Status</p><p className="font-semibold text-emerald-700">{tenant.subscriptionStatus}</p></div>
                <div><p className="text-xs text-slate-500">Workstation Allowance</p><p className="font-mono font-semibold">{workstations.length} / {tenant.workstationLimit} PCs</p></div>
                <div><p className="text-xs text-slate-500">Branch Allowance</p><p className="font-mono font-semibold">{branches.length} / {tenant.branchLimit} Branches</p></div>
                <div><p className="text-xs text-slate-500">Monthly Fee</p><p className="font-mono font-semibold">{currency} {(tenant.monthlyFee || 0).toLocaleString()}</p></div>
                <div><p className="text-xs text-slate-500">Grace Period</p><p className="font-mono font-semibold">{tenant.gracePeriodDays ?? 7} Days</p></div>
              </div>
            </div>
          )}

          {/* 15. SETTINGS */}
          {activeTab === 'settings' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await updateTenantRecord(
                  tenant.id,
                  bizSettings,
                  'TENANT_SETTINGS_UPDATED',
                  `Updated branding & lock screen message for ${bizSettings.businessName}.`
                );
                await onRefresh();
                showBanner('ok', 'Business branding and Windows lock screen settings saved.');
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4"
            >
              <h2 className="text-base font-semibold text-slate-900">Business Branding & Lock Screen Settings</h2>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Business Name (Displayed on Windows Lock Screen)</label>
                <input value={bizSettings.businessName} onChange={(e) => setBizSettings({ ...bizSettings, businessName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input value={bizSettings.phone} onChange={(e) => setBizSettings({ ...bizSettings, phone: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                  <input value={bizSettings.city} onChange={(e) => setBizSettings({ ...bizSettings, city: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Windows Lock Screen Welcome Message</label>
                <textarea rows={3} value={bizSettings.welcomeMessage} onChange={(e) => setBizSettings({ ...bizSettings, welcomeMessage: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg" />
              </div>
              <button type="submit" className="px-5 py-2.5 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg">Save Settings</button>
            </form>
          )}
        </div>
      </main>

      {/* Enrollment JSON Modal */}
      {provisionBundle && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Windows Workstation Enrollment Bundle (appsettings.json)</h3>
              <button type="button" onClick={() => setProvisionBundle(null)} className="text-xs text-slate-500">Close</button>
            </div>
            <p className="text-xs text-slate-600">
              Save this file and pass it to <code className="font-mono">Install-GadsaAgent.ps1 -EnrollmentConfigPath enrollment.json</code> on the target Windows 10/11 PC.
            </p>
            <pre className="bg-slate-950 text-emerald-300 font-mono text-xs p-4 rounded-lg overflow-auto max-h-72">
              {JSON.stringify({ GadsaAgent: provisionBundle }, null, 2)}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const blob = new Blob([JSON.stringify({ GadsaAgent: provisionBundle }, null, 2)], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `gadsa-enrollment-${String(provisionBundle.DeviceUid || 'pc')}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-4 py-2 text-xs font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
              >
                Download JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
