import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Database,
  Lock,
  LogOut,
  RefreshCw,
  Shield,
  ShieldCheck,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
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
  WorkstationInstallCode,
} from './types/domain';
import {
  fetchPlatformOverview,
  fetchTenantWorkspace,
  initializeCommercialWorkspace,
} from './services/firestoreRepository';
import { talksasaAuthApi, type TalkSasaAuthStatus } from './services/apiClient';
import {
  clearTalkSasaToken,
  getTalkSasaToken,
  setTalkSasaToken,
} from './services/sessionToken';
import { SuperAdminPortal } from './components/super-admin/SuperAdminPortal';
import { BusinessOwnerPortal } from './components/owner/BusinessOwnerPortal';
import { AttendantPortal } from './components/attendant/AttendantPortal';
import { AgentProtocolConsole } from './components/agent/AgentProtocolConsole';
import { BrandLogo } from './components/BrandLogo';

type PortalMode = 'SUPER_ADMIN' | 'BUSINESS_OWNER' | 'ATTENDANT' | 'AGENT_CONSOLE';

interface PlatformDataState {
  tenants: Tenant[];
  plans: SubscriptionPlan[];
  subscriptionPayments: PaymentRecord[];
  tickets: SupportTicket[];
  notifications: PlatformNotification[];
  auditLogs: AuditLog[];
  settings: PlatformSettings;
  allBranches: Branch[];
  allWorkstations: Workstation[];
  allActiveSessions: SessionRecord[];
}

interface TenantWorkspaceState {
  tenant: Tenant | null;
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
}

const DEFAULT_SETTINGS: PlatformSettings = {
  id: 'global',
  platformName: 'GADSA CYBER TIMER',
  supportEmail: 'sadc@gadsasystems.co.ke',
  defaultGracePeriodDays: 7,
  commandExpirySeconds: 90,
  replayWindowSeconds: 300,
  minAgentVersion: '1.4.0-win',
  requireEmailVerification: true,
  enforceStrictPrivacyBoundary: true,
};

const EMPTY_PLATFORM: PlatformDataState = {
  tenants: [],
  plans: [],
  subscriptionPayments: [],
  tickets: [],
  notifications: [],
  auditLogs: [],
  settings: DEFAULT_SETTINGS,
  allBranches: [],
  allWorkstations: [],
  allActiveSessions: [],
};

const EMPTY_WORKSPACE: TenantWorkspaceState = {
  tenant: null,
  branches: [],
  workstations: [],
  packages: [],
  customers: [],
  sessions: [],
  payments: [],
  commands: [],
  expenses: [],
  policies: [],
  staff: [],
  installCodes: [],
  auditLogs: [],
  notifications: [],
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<TalkSasaAuthStatus | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  // Main operator sign-in form (TalkSasa Server)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Dedicated bottom-right SADC Super Admin modal state (credentials verified only on TalkSasa server)
  const [sadcModalOpen, setSadcModalOpen] = useState(false);
  const [sadcEmail, setSadcEmail] = useState('sadc@gadsasystems.co.ke');
  const [sadcPassword, setSadcPassword] = useState('');
  const [sadcConfirmPassword, setSadcConfirmPassword] = useState('');
  const [sadcBusy, setSadcBusy] = useState(false);
  const [sadcError, setSadcError] = useState<string | null>(null);

  const [portalMode, setPortalMode] = useState<PortalMode>('SUPER_ADMIN');
  const [selectedTenantId, setSelectedTenantId] = useState<string>('');
  const [agentTargetWsId, setAgentTargetWsId] = useState<string | undefined>(undefined);

  const [platformData, setPlatformData] = useState<PlatformDataState>(EMPTY_PLATFORM);
  const [workspaceData, setWorkspaceData] = useState<TenantWorkspaceState>(EMPTY_WORKSPACE);
  const [loadingPlatform, setLoadingPlatform] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [initializingSeed, setInitializingSeed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Live command status stream pushed from /ws/console
  const [liveCommands, setLiveCommands] = useState<
    Array<{ commandId: string; status: string; acknowledgedAt?: string; errorDetails?: string }>
  >([]);
  const consoleWsRef = useRef<WebSocket | null>(null);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await talksasaAuthApi.getStatus();
      setAuthStatus(status);
      setSadcEmail(status.superAdminEmail || 'sadc@gadsasystems.co.ke');
    } catch {
      // Keep graceful defaults if server is restarting
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const isSuperAdmin = userProfile?.role === 'SUPER_ADMIN';
  const isOwnerOrManager =
    userProfile?.role === 'BUSINESS_OWNER' || userProfile?.role === 'BRANCH_MANAGER';
  const isAttendant = userProfile?.role === 'ATTENDANT';

  const loadPlatform = useCallback(async () => {
    if (!userProfile) return;
    setLoadingPlatform(true);
    setLoadError(null);
    try {
      if (userProfile.role === 'SUPER_ADMIN') {
        const overview = await fetchPlatformOverview();
        setPlatformData(overview);
        setSelectedTenantId((prev) => {
          if (prev && overview.tenants.some((t) => t.id === prev)) return prev;
          return overview.tenants[0]?.id || '';
        });
      } else if (userProfile.tenantId && userProfile.tenantId !== 'pending') {
        setSelectedTenantId(userProfile.tenantId);
        setPortalMode((prev) => {
          if (userProfile.role === 'ATTENDANT') return 'ATTENDANT';
          if (prev === 'SUPER_ADMIN') return 'BUSINESS_OWNER';
          return prev;
        });
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load platform data.');
    } finally {
      setLoadingPlatform(false);
    }
  }, [userProfile]);

  useEffect(() => {
    if (userProfile) {
      void loadPlatform();
    }
  }, [userProfile, loadPlatform]);

  const selectedTenant = useMemo(
    () => workspaceData.tenant || platformData.tenants.find((t) => t.id === selectedTenantId) || null,
    [workspaceData.tenant, platformData.tenants, selectedTenantId]
  );

  const loadWorkspace = useCallback(
    async (tenantId: string) => {
      if (!tenantId || !userProfile) return;
      setLoadingWorkspace(true);
      try {
        const canReadCustomers = !isSuperAdmin || userProfile.tenantId === tenantId;
        const ws = await fetchTenantWorkspace(tenantId, canReadCustomers);
        setWorkspaceData({
          tenant: ws.tenant,
          branches: ws.branches,
          workstations: ws.workstations,
          packages: ws.packages,
          customers: ws.customers,
          sessions: ws.sessions,
          payments: ws.payments,
          commands: ws.commands,
          expenses: ws.expenses,
          policies: ws.policies,
          staff: ws.staff,
          installCodes: ws.installCodes || [],
          auditLogs: ws.auditLogs || [],
          notifications: ws.notifications || [],
        });
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load business workspace.');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [isSuperAdmin, userProfile]
  );

  useEffect(() => {
    if (userProfile && selectedTenantId && portalMode !== 'SUPER_ADMIN') {
      void loadWorkspace(selectedTenantId);
    }
  }, [userProfile, selectedTenantId, portalMode, loadWorkspace]);

  // Connect live /ws/console WebSocket using TalkSasa in-memory Bearer token
  useEffect(() => {
    const token = getTalkSasaToken();
    if (!userProfile || !token) {
      if (consoleWsRef.current) {
        consoleWsRef.current.close();
        consoleWsRef.current = null;
      }
      return;
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const scope = portalMode === 'SUPER_ADMIN' ? '*' : selectedTenantId || '*';
    const url = `${wsProtocol}//${window.location.host}/ws/console?token=${encodeURIComponent(token)}&tenantId=${encodeURIComponent(scope)}`;
    const ws = new WebSocket(url);
    consoleWsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.type === 'CONSOLE_INIT' && Array.isArray(msg.snapshot?.recentCommands)) {
          setLiveCommands(
            msg.snapshot.recentCommands.map(
              (c: {
                commandId: string;
                status: string;
                acknowledgedAt?: string;
                errorDetails?: string;
              }) => ({
                commandId: c.commandId,
                status: c.status,
                acknowledgedAt: c.acknowledgedAt,
                errorDetails: c.errorDetails,
              })
            )
          );
        } else if (msg.type === 'COMMAND_UPDATE' && msg.data?.commandId) {
          const incoming = msg.data as {
            commandId: string;
            status: string;
            acknowledgedAt?: string;
            errorDetails?: string;
          };
          setLiveCommands((prev) => {
            const idx = prev.findIndex((c) => c.commandId === incoming.commandId);
            if (idx >= 0) {
              const copy = [...prev];
              copy[idx] = {
                commandId: incoming.commandId,
                status: incoming.status,
                acknowledgedAt: incoming.acknowledgedAt,
                errorDetails: incoming.errorDetails,
              };
              return copy;
            }
            return [
              {
                commandId: incoming.commandId,
                status: incoming.status,
                acknowledgedAt: incoming.acknowledgedAt,
                errorDetails: incoming.errorDetails,
              },
              ...prev.slice(0, 99),
            ];
          });
        }
      } catch {
        // Ignore malformed frame
      }
    };

    return () => {
      ws.close();
      consoleWsRef.current = null;
    };
  }, [userProfile, portalMode, selectedTenantId]);

  const handleOperatorLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setAuthError(null);
    try {
      const result = await talksasaAuthApi.login(loginEmail.trim(), loginPassword);
      setTalkSasaToken(result.token);
      setAuthStatus(result.hosting);
      setUserProfile(result.user);
      setPortalMode(
        result.user.role === 'SUPER_ADMIN'
          ? 'SUPER_ADMIN'
          : result.user.role === 'ATTENDANT'
            ? 'ATTENDANT'
            : 'BUSINESS_OWNER'
      );
      setLoginPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed on the server.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleOpenSadc = async () => {
    setSadcError(null);
    setSadcPassword('');
    setSadcConfirmPassword('');
    if (userProfile?.role === 'SUPER_ADMIN') {
      setPortalMode('SUPER_ADMIN');
      return;
    }
    await refreshAuthStatus();
    setSadcModalOpen(true);
  };

  const handleSadcSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const isClaimMode = Boolean(authStatus?.requiresFirstRunClaim);

    if (isClaimMode && sadcPassword !== sadcConfirmPassword) {
      setSadcError('Passwords do not match.');
      return;
    }

    setSadcBusy(true);
    setSadcError(null);
    try {
      const result = isClaimMode
        ? await talksasaAuthApi.claimSadcSuperAdmin(sadcEmail.trim(), sadcPassword)
        : await talksasaAuthApi.login(sadcEmail.trim(), sadcPassword);

      setTalkSasaToken(result.token);
      setAuthStatus(result.hosting);
      setUserProfile(result.user);
      setPortalMode('SUPER_ADMIN');
      setSadcPassword('');
      setSadcConfirmPassword('');
      setSadcModalOpen(false);
    } catch (err) {
      setSadcError(err instanceof Error ? err.message : 'SADC authentication failed.');
    } finally {
      setSadcBusy(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await talksasaAuthApi.logout();
    } catch {
      // Ignore transient logout network error
    } finally {
      clearTalkSasaToken();
      setUserProfile(null);
      setPlatformData(EMPTY_PLATFORM);
      setWorkspaceData(EMPTY_WORKSPACE);
      setLiveCommands([]);
    }
  };

  const handleInitializeWorkspace = async () => {
    setInitializingSeed(true);
    setLoadError(null);
    try {
      await initializeCommercialWorkspace();
      await loadPlatform();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to initialize workspace.');
    } finally {
      setInitializingSeed(false);
    }
  };

  const handleOpenTenantPortal = (tenantId: string, target: 'BUSINESS_OWNER' | 'ATTENDANT') => {
    setSelectedTenantId(tenantId);
    setPortalMode(target);
  };

  const handleOpenAgentConsole = (ws: Workstation) => {
    setSelectedTenantId(ws.tenantId);
    setAgentTargetWsId(ws.id);
    setPortalMode('AGENT_CONSOLE');
  };

  const handleRefreshAll = async () => {
    await loadPlatform();
    if (selectedTenantId && portalMode !== 'SUPER_ADMIN') {
      await loadWorkspace(selectedTenantId);
    }
  };

  const renderSadcModal = () => {
    if (!sadcModalOpen) return null;
    const isClaimMode = Boolean(authStatus?.requiresFirstRunClaim);

    return (
      <div className="fixed inset-0 z-50 bg-purple-950/75 backdrop-blur-xs flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-white text-slate-900 shadow-2xl border border-purple-200 overflow-hidden">
          <div className="px-6 py-4 gadsa-purple-grid text-yellow-300 flex items-center justify-between border-b border-purple-700">
            <div className="flex items-center gap-2.5">
              <div className="w-7 h-7 rounded-lg bg-green-500 flex items-center justify-center">
                <Lock className="w-4 h-4 text-purple-950" />
              </div>
              <div>
                <h3 className="text-sm font-bold tracking-wide text-yellow-300">
                  {isClaimMode ? 'SADC First-Run Server Claim' : 'SADC Super Admin Sign In'}
                </h3>
                <p className="text-[11px] text-yellow-200/90">
                  Gadsa Systems Platform Console
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSadcModalOpen(false)}
              className="p-1.5 rounded-lg text-yellow-200 hover:text-yellow-300 hover:bg-purple-800/80 cursor-pointer"
              aria-label="Close SADC modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleSadcSubmit} className="p-6 space-y-4">
            {isClaimMode && (
              <div className="rounded-lg bg-purple-50 border border-purple-200 px-3.5 py-2.5 text-xs text-purple-950 leading-relaxed">
                <strong>One-time Server Setup:</strong> Set the Super Admin password for{' '}
                <code className="font-mono font-semibold">{sadcEmail}</code>. It will be salted and
                hashed with <code className="font-mono">scrypt</code> on the server and this claim
                form will permanently lock once saved.
              </div>
            )}

            {sadcError && (
              <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                {sadcError}
              </div>
            )}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-purple-950">
                Super Admin Email
              </label>
              <input
                type="email"
                required
                readOnly={isClaimMode}
                value={sadcEmail}
                onChange={(e) => setSadcEmail(e.target.value)}
                className="w-full rounded-lg border border-purple-200 bg-purple-50/40 px-3 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-green-500"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-purple-950">
                {isClaimMode ? 'Set Super Admin Password' : 'Password'}
              </label>
              <input
                type="password"
                required
                minLength={8}
                autoComplete={isClaimMode ? 'new-password' : 'current-password'}
                value={sadcPassword}
                onChange={(e) => setSadcPassword(e.target.value)}
                placeholder={
                  isClaimMode
                    ? 'Enter your Super Admin password (min 8 chars)'
                    : 'Enter SADC Super Admin password'
                }
                className="w-full rounded-lg border border-purple-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-green-500"
              />
            </div>

            {isClaimMode && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-purple-950">
                  Confirm Super Admin Password
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  autoComplete="new-password"
                  value={sadcConfirmPassword}
                  onChange={(e) => setSadcConfirmPassword(e.target.value)}
                  placeholder="Re-enter password to confirm"
                  className="w-full rounded-lg border border-purple-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-green-500"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={sadcBusy}
              className="w-full py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold hover:bg-green-500 disabled:opacity-60 transition-colors cursor-pointer"
            >
              {sadcBusy
                ? 'Authenticating...'
                : isClaimMode
                  ? 'Save Password & Enter Super Admin'
                  : 'Sign In to Super Admin'}
            </button>
          </form>
        </div>
      </div>
    );
  };

  if (statusLoading) {
    return (
      <div className="min-h-screen gadsa-hero-blend flex items-center justify-center text-yellow-300">
        <div className="flex items-center gap-3 text-sm text-yellow-200">
          <RefreshCw className="w-4 h-4 animate-spin text-green-400" />
          <span>Connecting to GADSA Cyber Timer Servers...</span>
        </div>
      </div>
    );
  }

  // Unauthenticated Sign-In Gate
  if (!userProfile) {
    return (
      <div className="min-h-screen gadsa-hero-blend text-white flex flex-col justify-between">
        {/* Top Purple Grid Bar with Yellow Text & Attached Logo */}
        <header className="w-full gadsa-purple-grid border-b border-purple-700/80 text-yellow-300">
          <div className="max-w-6xl w-full mx-auto px-6 py-4 flex items-center justify-between gap-4">
            <BrandLogo variant="header" />
            <span className="text-xs text-yellow-200 font-mono whitespace-nowrap">
              Multi-Tenant Control Platform
            </span>
          </div>
        </header>

        <main className="max-w-5xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <BrandLogo variant="hero" />
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
              Commercial Cyber Cafe Billing, Workstation Control &amp; Policy Security
            </h1>
            <p className="text-sm sm:text-base text-green-100/95 leading-relaxed max-w-xl">
              Hosted and managed directly on dedicated servers with strict multi-tenant data
              isolation, payment-before-unlock workstation control, native Windows 10/11 agent
              enforcement, and 18 exportable business intelligence reports.
            </p>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl bg-white text-slate-900 p-8 shadow-2xl border-2 border-purple-300/60 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-purple-950">Operator Sign In</h2>
                <p className="text-xs text-slate-600 mt-1">
                  Sign in with your business owner, branch manager, or attendant account.
                </p>
              </div>

              {authError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                  {authError}
                </div>
              )}

              <form onSubmit={handleOperatorLogin} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-purple-950">
                    Operator Email
                  </label>
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="operator@yourcybercafe.co.ke"
                    className="w-full rounded-lg border border-purple-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-green-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-purple-950">Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    autoComplete="current-password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-lg border border-purple-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-green-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={signingIn}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-gradient-to-r from-green-600 via-emerald-600 to-purple-700 text-white text-sm font-semibold hover:from-green-500 hover:to-purple-600 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-yellow-300" />
                  {signingIn ? 'Authenticating...' : 'Sign In'}
                </button>
              </form>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Secured with salted <code className="font-mono">scrypt</code> credentials and
                server-verified bearer sessions.
              </p>
            </div>
          </div>
        </main>

        {/* Bottom Purple Grid Footer with Yellow Text, Attached Logo & SADC Button */}
        <footer className="w-full gadsa-purple-grid border-t border-purple-700/80 text-yellow-300">
          <div className="max-w-6xl w-full mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4">
            <BrandLogo variant="footer" />
            <span className="text-xs text-yellow-200">
              &copy; {new Date().getFullYear()} Gadsa Systems. All rights reserved.
            </span>
            <button
              type="button"
              onClick={() => void handleOpenSadc()}
              className="px-2.5 py-1 rounded-md border border-yellow-300/60 bg-purple-950/75 text-[11px] font-mono font-semibold tracking-wider text-yellow-300 hover:text-purple-950 hover:border-green-400 hover:bg-green-400 transition-colors cursor-pointer"
              title="SADC Super Admin Access"
            >
              SADC
            </button>
          </div>
        </footer>
        {renderSadcModal()}
      </div>
    );
  }

  const tenantAuditLogs =
    workspaceData.auditLogs.length > 0
      ? workspaceData.auditLogs
      : platformData.auditLogs.filter((log) => log.tenantId === selectedTenantId);
  const tenantNotifications =
    workspaceData.notifications.length > 0
      ? workspaceData.notifications
      : platformData.notifications.filter(
          (n) => n.tenantId === selectedTenantId || n.tenantId === 'ALL'
        );

  return (
    <div className="min-h-screen gadsa-workspace-surface text-slate-900 flex flex-col">
      {/* Purple Grid Top Navigation Bar with Yellow Typography & Attached Logo */}
      <header className="sticky top-0 z-30 gadsa-purple-grid text-yellow-300 border-b border-purple-700/80 shadow-sm print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 py-2.5 flex items-center justify-between gap-4">
          {/* Zone 1: Logo + Brand Wordmark */}
          <BrandLogo variant="header" />

          {/* Zone 2: Primary Portal Switcher (Strict Role-Separated Autonomy) */}
          <nav className="flex items-center gap-1.5 overflow-x-auto">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setPortalMode('SUPER_ADMIN')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 cursor-pointer ${
                  portalMode === 'SUPER_ADMIN'
                    ? 'bg-green-500 text-purple-950 shadow-xs'
                    : 'text-yellow-200 hover:text-yellow-300 hover:bg-purple-800/80'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Super Admin (SaaS Governance)
              </button>
            )}
            {isOwnerOrManager && (
              <button
                type="button"
                onClick={() => setPortalMode('BUSINESS_OWNER')}
                disabled={!selectedTenantId}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                  portalMode === 'BUSINESS_OWNER'
                    ? 'bg-green-500 text-purple-950 shadow-xs'
                    : 'text-yellow-200 hover:text-yellow-300 hover:bg-purple-800/80'
                }`}
              >
                <Building2 className="w-3.5 h-3.5" />
                Business Owner
              </button>
            )}
            {(isOwnerOrManager || isAttendant) && (
              <button
                type="button"
                onClick={() => setPortalMode('ATTENDANT')}
                disabled={!selectedTenantId}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                  portalMode === 'ATTENDANT'
                    ? 'bg-green-500 text-purple-950 shadow-xs'
                    : 'text-yellow-200 hover:text-yellow-300 hover:bg-purple-800/80'
                }`}
              >
                <Zap className="w-3.5 h-3.5" />
                Attendant POS
              </button>
            )}
            {isOwnerOrManager && (
              <button
                type="button"
                onClick={() => setPortalMode('AGENT_CONSOLE')}
                disabled={!selectedTenantId}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                  portalMode === 'AGENT_CONSOLE'
                    ? 'bg-green-500 text-purple-950 shadow-xs'
                    : 'text-yellow-200 hover:text-yellow-300 hover:bg-purple-800/80'
                }`}
              >
                <Terminal className="w-3.5 h-3.5" />
                Windows Agent
              </button>
            )}
          </nav>

          {/* Zone 3: Tenant Selector + Operator Sign Out */}
          <div className="flex items-center gap-3 shrink-0">
            {portalMode !== 'SUPER_ADMIN' && platformData.tenants.length > 0 && isSuperAdmin && (
              <select
                aria-label="Select business tenant"
                value={selectedTenantId}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                className="hidden md:block bg-purple-950 border border-yellow-300/50 text-yellow-200 text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-green-400 max-w-[190px]"
              >
                {platformData.tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.businessName}
                  </option>
                ))}
              </select>
            )}

            <div className="hidden sm:block text-right leading-tight">
              <div className="text-xs font-semibold text-yellow-300 truncate max-w-[160px]">
                {userProfile.displayName || userProfile.email}
              </div>
              <div className="text-[10px] text-yellow-200/90 uppercase tracking-wider">
                {userProfile.role.replace('_', ' ')}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              title="Sign out"
              className="p-2 rounded-lg text-yellow-200 hover:text-purple-950 hover:bg-green-400 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Error Bar */}
      {loadError && (
        <div className="bg-rose-50 border-b border-rose-200 px-6 py-2.5 text-xs text-rose-800 flex items-center justify-between gap-4 print:hidden">
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            className="underline font-medium cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {/* Optional Empty State Reset Banner */}
      {isSuperAdmin && !loadingPlatform && platformData.tenants.length === 0 && (
        <div className="max-w-4xl mx-auto mt-10 px-6">
          <div className="bg-white border border-purple-200 rounded-2xl p-8 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-xl bg-purple-50 text-purple-700 mx-auto flex items-center justify-center">
              <Database className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-purple-950">
              Initialize GADSA Cyber Timer Commercial Database
            </h2>
            <p className="text-sm text-slate-600 max-w-lg mx-auto">
              Populate starter subscription plans, multi-tenant cyber cafes, branches, workstations,
              pricing packages, security policies, and accounting records on your server.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleInitializeWorkspace}
                disabled={initializingSeed}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold hover:bg-green-500 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${initializingSeed ? 'animate-spin' : ''}`} />
                {initializingSeed ? 'Initializing Data...' : 'Initialize Commercial Starter Data'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Portal Workspace */}
      <div className="flex-1">
        {portalMode === 'SUPER_ADMIN' && isSuperAdmin && (
          <SuperAdminPortal
            tenants={platformData.tenants}
            plans={platformData.plans}
            subscriptionPayments={platformData.subscriptionPayments}
            tickets={platformData.tickets}
            notifications={platformData.notifications}
            auditLogs={platformData.auditLogs}
            settings={platformData.settings}
            allBranches={platformData.allBranches}
            allWorkstations={platformData.allWorkstations}
            allActiveSessions={platformData.allActiveSessions}
            onRefresh={loadPlatform}
            onOpenTenantPortal={handleOpenTenantPortal}
            onInitializeWorkspace={handleInitializeWorkspace}
            loading={loadingPlatform || initializingSeed}
          />
        )}

        {portalMode === 'BUSINESS_OWNER' && isOwnerOrManager && selectedTenant && (
          <BusinessOwnerPortal
            tenant={selectedTenant}
            branches={workspaceData.branches}
            workstations={workspaceData.workstations}
            packages={workspaceData.packages}
            customers={workspaceData.customers}
            sessions={workspaceData.sessions}
            payments={workspaceData.payments}
            commands={workspaceData.commands}
            expenses={workspaceData.expenses}
            policies={workspaceData.policies}
            staff={workspaceData.staff}
            installCodes={workspaceData.installCodes}
            auditLogs={tenantAuditLogs}
            notifications={tenantNotifications}
            liveCommands={liveCommands}
            onRefresh={handleRefreshAll}
            onOpenAttendant={() => setPortalMode('ATTENDANT')}
            onOpenAgentConsole={handleOpenAgentConsole}
          />
        )}

        {portalMode === 'ATTENDANT' && (isOwnerOrManager || isAttendant) && selectedTenant && (
          <AttendantPortal
            tenant={selectedTenant}
            currentUser={userProfile}
            workstations={workspaceData.workstations}
            packages={workspaceData.packages}
            customers={workspaceData.customers}
            sessions={workspaceData.sessions}
            commands={workspaceData.commands}
            onRefresh={handleRefreshAll}
            onOpenAgentConsole={handleOpenAgentConsole}
          />
        )}

        {portalMode === 'AGENT_CONSOLE' && isOwnerOrManager && selectedTenant && (
          <AgentProtocolConsole
            tenant={selectedTenant}
            workstations={workspaceData.workstations}
            initialWorkstationId={agentTargetWsId}
            onRefresh={handleRefreshAll}
          />
        )}

        {portalMode !== 'SUPER_ADMIN' && !selectedTenant && !loadingPlatform && !loadingWorkspace && (
          <div className="max-w-xl mx-auto mt-16 px-6 text-center space-y-3">
            <h2 className="text-base font-semibold text-slate-900">No Business Tenant Selected</h2>
            <p className="text-sm text-slate-600">
              Select a business tenant from the Gadsa Super Admin Portal to open its owner,
              attendant, or workstation agent workspace.
            </p>
          </div>
        )}
      </div>

      {/* Purple Grid Footer with Attached Logo, Yellow Text & Dedicated Right-Corner SADC Button */}
      <footer className="gadsa-purple-grid border-t border-purple-700/80 px-4 sm:px-6 py-3.5 text-xs text-yellow-300 flex flex-wrap items-center justify-between gap-4 print:hidden">
        <BrandLogo variant="footer" />
        <span className="text-yellow-200">
          &copy; {new Date().getFullYear()} Gadsa Systems &middot; GADSA CYBER TIMER
        </span>
        <button
          type="button"
          onClick={() => void handleOpenSadc()}
          className="px-2.5 py-1 rounded-md border border-yellow-300/60 bg-purple-950/75 text-[11px] font-mono font-semibold tracking-wider text-yellow-300 hover:bg-green-400 hover:text-purple-950 hover:border-green-400 transition-colors cursor-pointer"
          title="SADC Super Admin Console"
        >
          SADC
        </button>
      </footer>
      {renderSadcModal()}
    </div>
  );
}
