import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  Building2,
  Database,
  LogOut,
  Monitor,
  RefreshCw,
  Shield,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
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
} from './types/domain';
import {
  ensureCurrentUserProfile,
  fetchPlatformOverview,
  fetchTenantWorkspace,
  initializeCommercialWorkspace,
} from './services/firestoreRepository';
import { SuperAdminPortal } from './components/super-admin/SuperAdminPortal';
import { BusinessOwnerPortal } from './components/owner/BusinessOwnerPortal';
import { AttendantPortal } from './components/attendant/AttendantPortal';
import { AgentProtocolConsole } from './components/agent/AgentProtocolConsole';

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
}

const DEFAULT_SETTINGS: PlatformSettings = {
  id: 'global',
  platformName: 'GADSA CYBER TIMER',
  supportEmail: 'support@gadsasystems.com',
  defaultGracePeriodDays: 5,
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
};

export default function App() {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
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

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (!user) {
        setUserProfile(null);
        setPlatformData(EMPTY_PLATFORM);
        setWorkspaceData(EMPTY_WORKSPACE);
      }
    });
    return () => unsub();
  }, []);

  const isSuperAdmin =
    userProfile?.role === 'SUPER_ADMIN' || firebaseUser?.email === 'gadmoz@gmail.com';

  const loadPlatform = useCallback(async () => {
    if (!auth.currentUser) return;
    setLoadingPlatform(true);
    setLoadError(null);
    try {
      const profile = await ensureCurrentUserProfile();
      setUserProfile(profile);

      if (profile?.role === 'SUPER_ADMIN' || auth.currentUser.email === 'gadmoz@gmail.com') {
        const overview = await fetchPlatformOverview();
        setPlatformData(overview);
        setSelectedTenantId((prev) => {
          if (prev && overview.tenants.some((t) => t.id === prev)) return prev;
          return overview.tenants[0]?.id || '';
        });
      } else if (profile?.tenantId && profile.tenantId !== 'pending') {
        setSelectedTenantId(profile.tenantId);
        setPortalMode(profile.role === 'ATTENDANT' ? 'ATTENDANT' : 'BUSINESS_OWNER');
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load platform records.');
    } finally {
      setLoadingPlatform(false);
    }
  }, []);

  useEffect(() => {
    if (firebaseUser) {
      void loadPlatform();
    }
  }, [firebaseUser, loadPlatform]);

  const selectedTenant = useMemo(
    () => platformData.tenants.find((t) => t.id === selectedTenantId) || null,
    [platformData.tenants, selectedTenantId]
  );

  const loadWorkspace = useCallback(
    async (tenantId: string) => {
      if (!tenantId || !auth.currentUser) return;
      setLoadingWorkspace(true);
      try {
        const tenantObj = platformData.tenants.find((t) => t.id === tenantId);
        // Respect Super Admin customer PII privacy barrier: only read /customers if user is owner/staff of that tenant
        const canReadCustomers =
          !isSuperAdmin ||
          tenantObj?.ownerUid === auth.currentUser.uid ||
          userProfile?.tenantId === tenantId;

        const ws = await fetchTenantWorkspace(tenantId, canReadCustomers);
        setWorkspaceData(ws);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load business workspace.');
      } finally {
        setLoadingWorkspace(false);
      }
    },
    [platformData.tenants, isSuperAdmin, userProfile?.tenantId]
  );

  useEffect(() => {
    if (firebaseUser && selectedTenantId && portalMode !== 'SUPER_ADMIN') {
      void loadWorkspace(selectedTenantId);
    }
  }, [firebaseUser, selectedTenantId, portalMode, loadWorkspace]);

  // Connect live /ws/console WebSocket for real-time command execution & ACK streaming
  useEffect(() => {
    if (!firebaseUser) {
      if (consoleWsRef.current) {
        consoleWsRef.current.close();
        consoleWsRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const connectConsole = async () => {
      try {
        const idToken = await firebaseUser.getIdToken();
        if (cancelled) return;
        const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const scope = portalMode === 'SUPER_ADMIN' ? '*' : selectedTenantId || '*';
        const url = `${wsProtocol}//${window.location.host}/ws/console?token=${encodeURIComponent(idToken)}&tenantId=${encodeURIComponent(scope)}`;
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
            // Ignore malformed message
          }
        };
      } catch {
        // Ignore transient WS setup error
      }
    };

    void connectConsole();

    return () => {
      cancelled = true;
      if (consoleWsRef.current) {
        consoleWsRef.current.close();
        consoleWsRef.current = null;
      }
    };
  }, [firebaseUser, portalMode, selectedTenantId]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleInitializeWorkspace = async () => {
    setInitializingSeed(true);
    setLoadError(null);
    try {
      await initializeCommercialWorkspace();
      await loadPlatform();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to initialize commercial workspace.');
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

  // Loading auth state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B1426] flex items-center justify-center text-white">
        <div className="flex items-center gap-3 text-sm text-slate-300">
          <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
          <span>Initializing GADSA Cyber Timer...</span>
        </div>
      </div>
    );
  }

  // Unauthenticated Sign-In Gate
  if (!firebaseUser) {
    return (
      <div className="min-h-screen bg-[#0B1426] text-white flex flex-col justify-between">
        <div className="max-w-6xl w-full mx-auto px-6 py-8 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-600 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-wide text-white">GADSA CYBER TIMER</div>
              <div className="text-[11px] text-slate-400">Gadsa Systems Commercial SaaS</div>
            </div>
          </div>
          <span className="text-xs text-slate-400 font-mono">Multi-Tenant Control Platform</span>
        </div>

        <main className="max-w-5xl w-full mx-auto px-6 py-12 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white leading-tight">
              Commercial Cyber Cafe Billing, Workstation Control &amp; Policy Security
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-xl">
              Operate independent cyber cafe tenants with strict data isolation, payment-before-unlock
              session control, real-time Windows 10/11 agent enforcement, and 18 exportable business
              intelligence reports.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4">
                <Shield className="w-5 h-5 text-blue-400 mb-2" />
                <div className="text-xs font-semibold text-white">HMAC-Signed Control</div>
                <p className="text-xs text-slate-400 mt-1">
                  16 authenticated commands with anti-replay nonces and live ACKs.
                </p>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4">
                <Monitor className="w-5 h-5 text-blue-400 mb-2" />
                <div className="text-xs font-semibold text-white">Windows 10/11 Agent</div>
                <p className="text-xs text-slate-400 mt-1">
                  Native .NET 8 Worker Service, WPF Kiosk Lock Shell, and OS policy engine.
                </p>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 p-4">
                <Building2 className="w-5 h-5 text-blue-400 mb-2" />
                <div className="text-xs font-semibold text-white">Tenant Isolation</div>
                <p className="text-xs text-slate-400 mt-1">
                  Super Admin governance paired with strict customer privacy barriers.
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl bg-white text-slate-900 p-8 shadow-2xl border border-slate-200 space-y-6">
              <div>
                <h2 className="text-lg font-bold text-slate-900">Operator Sign In</h2>
                <p className="text-xs text-slate-500 mt-1">
                  Authenticate with your Gadsa Systems or tenant operator account to access your
                  authorized portal.
                </p>
              </div>

              {authError && (
                <div className="rounded-lg bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-700">
                  {authError}
                </div>
              )}

              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingIn}
                className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl bg-[#0B1426] text-white text-sm font-semibold hover:bg-[#162442] disabled:opacity-60 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4 text-blue-400" />
                {signingIn ? 'Signing in...' : 'Sign in with Google'}
              </button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Protected by Firebase Authentication, per-tenant Firestore security rules, and
                server-verified bearer tokens for all workstation control APIs.
              </p>
            </div>
          </div>
        </main>

        <footer className="max-w-6xl w-full mx-auto px-6 py-6 border-t border-slate-800/80 text-xs text-slate-500 flex flex-wrap justify-between gap-2">
          <span>&copy; {new Date().getFullYear()} Gadsa Systems. All rights reserved.</span>
          <span>GADSA CYBER TIMER Platform</span>
        </footer>
      </div>
    );
  }

  const tenantAuditLogs = platformData.auditLogs.filter(
    (log) => log.tenantId === selectedTenantId
  );
  const tenantNotifications = platformData.notifications.filter(
    (n) => n.tenantId === selectedTenantId || n.tenantId === 'ALL'
  );

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Clean 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-[#0B1426] text-white border-b border-slate-800 print:hidden">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          {/* Zone 1: Wordmark */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600 flex items-center justify-center">
              <ShieldCheck className="w-4 h-4 text-white" />
            </div>
            <div className="leading-tight">
              <div className="text-sm font-bold tracking-tight whitespace-nowrap">
                GADSA Cyber Timer
              </div>
              <div className="text-[10px] text-slate-400 whitespace-nowrap">Gadsa Systems</div>
            </div>
          </div>

          {/* Zone 2: Primary Portal Switcher (Single-Line, Whitespace-Nowrap) */}
          <nav className="flex items-center gap-1 overflow-x-auto">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setPortalMode('SUPER_ADMIN')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 cursor-pointer ${
                  portalMode === 'SUPER_ADMIN'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
                }`}
              >
                <Shield className="w-3.5 h-3.5" />
                Super Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => setPortalMode('BUSINESS_OWNER')}
              disabled={!selectedTenantId}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                portalMode === 'BUSINESS_OWNER'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Business Owner
            </button>
            <button
              type="button"
              onClick={() => setPortalMode('ATTENDANT')}
              disabled={!selectedTenantId}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                portalMode === 'ATTENDANT'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <Zap className="w-3.5 h-3.5" />
              Attendant POS
            </button>
            <button
              type="button"
              onClick={() => setPortalMode('AGENT_CONSOLE')}
              disabled={!selectedTenantId}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 disabled:opacity-40 cursor-pointer ${
                portalMode === 'AGENT_CONSOLE'
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-300 hover:text-white hover:bg-slate-800/80'
              }`}
            >
              <Terminal className="w-3.5 h-3.5" />
              Windows Agent
            </button>
          </nav>

          {/* Zone 3: Tenant Selector (when in tenant portals) + Operator Sign Out */}
          <div className="flex items-center gap-3 shrink-0">
            {portalMode !== 'SUPER_ADMIN' && platformData.tenants.length > 0 && isSuperAdmin && (
              <select
                aria-label="Select business tenant"
                value={selectedTenantId}
                onChange={(e) => setSelectedTenantId(e.target.value)}
                className="hidden md:block bg-slate-900 border border-slate-700 text-white text-xs rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[190px]"
              >
                {platformData.tenants.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.businessName}
                  </option>
                ))}
              </select>
            )}

            <div className="hidden sm:block text-right leading-tight">
              <div className="text-xs font-medium text-white truncate max-w-[140px]">
                {userProfile?.displayName || firebaseUser.displayName || firebaseUser.email}
              </div>
              <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                {userProfile?.role?.replace('_', ' ') || 'OPERATOR'}
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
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

      {/* First-Run Commercial Workspace Initializer Banner */}
      {isSuperAdmin && !loadingPlatform && platformData.tenants.length === 0 && (
        <div className="max-w-4xl mx-auto mt-10 px-6">
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-4 shadow-sm">
            <div className="w-12 h-12 rounded-xl bg-blue-50 text-blue-600 mx-auto flex items-center justify-center">
              <Database className="w-6 h-6" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Initialize GADSA Cyber Timer Commercial Database
            </h2>
            <p className="text-sm text-slate-600 max-w-lg mx-auto">
              Your Cloud Firestore database is connected and secured. Populate starter subscription
              plans, 3 independent multi-tenant cyber cafes, branches, workstations, pricing
              packages, security policies, and accounting records—or register your first business
              manually below.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleInitializeWorkspace}
                disabled={initializingSeed}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 text-white text-sm font-semibold hover:bg-blue-700 disabled:opacity-60 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${initializingSeed ? 'animate-spin' : ''}`} />
                {initializingSeed ? 'Provisioning Tenants...' : 'Initialize Commercial Starter Data'}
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

        {portalMode === 'BUSINESS_OWNER' && selectedTenant && (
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
            auditLogs={tenantAuditLogs}
            notifications={tenantNotifications}
            liveCommands={liveCommands}
            onRefresh={handleRefreshAll}
            onOpenAttendant={() => setPortalMode('ATTENDANT')}
            onOpenAgentConsole={handleOpenAgentConsole}
          />
        )}

        {portalMode === 'ATTENDANT' && selectedTenant && (
          <AttendantPortal
            tenant={selectedTenant}
            workstations={workspaceData.workstations}
            packages={workspaceData.packages}
            customers={workspaceData.customers}
            sessions={workspaceData.sessions}
            commands={workspaceData.commands}
            onRefresh={handleRefreshAll}
            onOpenAgentConsole={handleOpenAgentConsole}
          />
        )}

        {portalMode === 'AGENT_CONSOLE' && selectedTenant && (
          <AgentProtocolConsole
            tenant={selectedTenant}
            workstations={workspaceData.workstations}
            initialWorkstationId={agentTargetWsId}
          />
        )}

        {portalMode !== 'SUPER_ADMIN' && !selectedTenant && !loadingPlatform && !loadingWorkspace && (
          <div className="max-w-xl mx-auto mt-16 px-6 text-center space-y-3">
            <h2 className="text-base font-semibold text-slate-900">No Business Tenant Selected</h2>
            <p className="text-sm text-slate-600">
              Select or initialize a business tenant from the Gadsa Super Admin Portal to open its
              owner, attendant, or workstation agent workspace.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
