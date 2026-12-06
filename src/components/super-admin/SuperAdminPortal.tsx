import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  DollarSign,
  FileCheck2,
  GitBranch,
  Layers,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  Monitor,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  AuditLog,
  Branch,
  PaymentRecord,
  PlatformNotification,
  PlatformSettings,
  SessionRecord,
  SubscriptionPlan,
  SupportTicket,
  Tenant,
  Workstation,
} from '../../types/domain';
import {
  createSubscriptionPlan,
  createSupportTicket,
  markNotificationRead,
  recordSubscriptionPayment,
  registerBusinessTenant,
  savePlatformSettings,
  updateSupportTicketDiagnostics,
  updateTenantRecord,
} from '../../services/firestoreRepository';
import { backendApi } from '../../services/apiClient';

export type SuperAdminTab =
  | 'dashboard'
  | 'businesses'
  | 'approvals'
  | 'subscriptions'
  | 'plans'
  | 'payments'
  | 'branches'
  | 'workstations'
  | 'revenue'
  | 'monitoring'
  | 'support'
  | 'notifications'
  | 'audit'
  | 'settings';

interface Props {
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
  onRefresh: () => Promise<void>;
  onOpenTenantPortal: (tenantId: string, target: 'BUSINESS_OWNER' | 'ATTENDANT') => void;
  onInitializeWorkspace: () => Promise<void>;
  loading: boolean;
}

const NAV_ITEMS: Array<{ id: SuperAdminTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'businesses', label: 'Registered Businesses', icon: Building2 },
  { id: 'approvals', label: 'Business Approvals', icon: ClipboardCheck },
  { id: 'subscriptions', label: 'Subscriptions', icon: FileCheck2 },
  { id: 'plans', label: 'Subscription Plans', icon: Layers },
  { id: 'payments', label: 'Subscription Payments', icon: CreditCard },
  { id: 'branches', label: 'Branch Management', icon: GitBranch },
  { id: 'workstations', label: 'Registered Workstations', icon: Monitor },
  { id: 'revenue', label: 'Platform Revenue', icon: DollarSign },
  { id: 'monitoring', label: 'System Monitoring', icon: Activity },
  { id: 'support', label: 'Technical Support', icon: LifeBuoy },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'audit', label: 'Security & Audit Logs', icon: Shield },
  { id: 'settings', label: 'Platform Settings', icon: Settings },
];

export const SuperAdminPortal: React.FC<Props> = ({
  tenants,
  plans,
  subscriptionPayments,
  tickets,
  notifications,
  auditLogs,
  settings,
  allBranches,
  allWorkstations,
  allActiveSessions,
  onRefresh,
  onOpenTenantPortal,
  onInitializeWorkspace,
  loading,
}) => {
  const [activeTab, setActiveTab] = useState<SuperAdminTab>('dashboard');
  const [searchTerm, setSearchTerm] = useState('');
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Live backend gateway telemetry
  const [gatewayStats, setGatewayStats] = useState<Awaited<
    ReturnType<typeof backendApi.getMonitoringSummary>
  > | null>(null);

  // Forms
  const [showRegisterModal, setShowRegisterModal] = useState(false);
  const [newBiz, setNewBiz] = useState({
    businessName: '',
    ownerName: '',
    ownerEmail: '',
    ownerPassword: '',
    phone: '',
    city: 'Nairobi',
    country: 'Kenya',
    currency: 'KES',
    planId: '',
    status: 'PENDING_APPROVAL' as Tenant['status'],
  });

  const [newPlan, setNewPlan] = useState({
    name: '',
    code: '',
    billingCycle: 'MONTHLY' as 'MONTHLY' | 'ANNUAL',
    price: 7500,
    currency: 'KES',
    workstationLimit: 25,
    branchLimit: 2,
    userLimit: 8,
    gracePeriodDays: 7,
    reportingTier: 'ADVANCED' as 'BASIC' | 'ADVANCED' | 'ENTERPRISE',
    deviceControlEnabled: true,
  });

  const [newSubPay, setNewSubPay] = useState({
    tenantId: '',
    amount: 11500,
    currency: 'KES',
    method: 'MPESA' as PaymentRecord['method'],
    reference: '',
  });

  const [settingsDraft, setSettingsDraft] = useState<PlatformSettings>(settings);
  const [editingLimitsTenant, setEditingLimitsTenant] = useState<Tenant | null>(null);
  const [limitForm, setLimitForm] = useState({ workstationLimit: 20, branchLimit: 1, planId: '' });

  const [diagDraft, setDiagDraft] = useState<Record<string, { scope: SupportTicket['diagnosticScope']; justification: string }>>({});
  const [newTicket, setNewTicket] = useState({ tenantId: '', subject: '', priority: 'MEDIUM' as SupportTicket['priority'] });

  useEffect(() => {
    setSettingsDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (activeTab === 'monitoring' || activeTab === 'dashboard') {
      backendApi
        .getMonitoringSummary()
        .then(setGatewayStats)
        .catch(() => setGatewayStats(null));
    }
  }, [activeTab]);

  const notify = (kind: 'ok' | 'err', text: string) => {
    setBanner({ kind, text });
    window.setTimeout(() => setBanner(null), 5000);
  };

  // Real KPI derivations from persisted Firestore records
  const metrics = useMemo(() => {
    const activeBusinesses = tenants.filter((t) => t.status === 'ACTIVE').length;
    const suspendedBusinesses = tenants.filter((t) => t.status === 'SUSPENDED').length;
    const pendingApprovals = tenants.filter((t) => t.status === 'PENDING_APPROVAL').length;
    const expiredSubscriptions = tenants.filter(
      (t) => t.subscriptionStatus === 'EXPIRED' || t.subscriptionStatus === 'GRACE_PERIOD'
    ).length;
    const onlineComputers = allWorkstations.filter((w) => w.online).length;
    const offlineComputers = allWorkstations.length - onlineComputers;
    const monthlyRevenue = tenants
      .filter((t) => t.status === 'ACTIVE' && t.subscriptionStatus === 'ACTIVE')
      .reduce((sum, t) => sum + (t.monthlyFee || 0), 0);
    const totalCollected = subscriptionPayments
      .filter((p) => p.status === 'COMPLETED')
      .reduce((sum, p) => sum + p.amount, 0);

    return {
      totalBusinesses: tenants.length,
      activeBusinesses,
      suspendedBusinesses,
      pendingApprovals,
      totalBranches: allBranches.length,
      totalComputers: allWorkstations.length,
      onlineComputers,
      offlineComputers,
      activeSessions: allActiveSessions.length,
      monthlyRevenue,
      totalCollected,
      expiredSubscriptions,
    };
  }, [tenants, allBranches, allWorkstations, allActiveSessions, subscriptionPayments]);

  const revenueChartData = useMemo(() => {
    const byPlan = new Map<string, number>();
    tenants.forEach((t) => {
      const label = t.planName || 'Unassigned';
      byPlan.set(label, (byPlan.get(label) || 0) + (t.monthlyFee || 0));
    });
    return Array.from(byPlan.entries()).map(([plan, mrr]) => ({ plan, mrr }));
  }, [tenants]);

  const fleetByTenantChart = useMemo(() => {
    return tenants.slice(0, 8).map((t) => {
      const pcs = allWorkstations.filter((w) => w.tenantId === t.id);
      return {
        name: t.businessName.slice(0, 16),
        online: pcs.filter((p) => p.online).length,
        offline: pcs.filter((p) => !p.online).length,
      };
    });
  }, [tenants, allWorkstations]);

  const handleRegisterBusiness = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBiz.businessName.trim() || !newBiz.ownerEmail.trim()) return;
    setBusy(true);
    try {
      const selectedPlan = plans.find((p) => p.id === newBiz.planId) || plans[0];
      await registerBusinessTenant({
        businessName: newBiz.businessName.trim(),
        ownerName: newBiz.ownerName.trim() || 'Business Owner',
        ownerEmail: newBiz.ownerEmail.trim(),
        ownerPassword: newBiz.ownerPassword.trim() || undefined,
        phone: newBiz.phone.trim(),
        city: newBiz.city.trim(),
        country: newBiz.country.trim(),
        currency: newBiz.currency,
        planId: selectedPlan?.id || 'plan_starter_mo',
        planName: selectedPlan?.name || 'Starter Cyber Monthly',
        workstationLimit: selectedPlan?.workstationLimit || 15,
        branchLimit: selectedPlan?.branchLimit || 1,
        userLimit: selectedPlan?.userLimit || 4,
        monthlyFee: selectedPlan ? (selectedPlan.billingCycle === 'ANNUAL' ? Math.round(selectedPlan.price / 12) : selectedPlan.price) : 4500,
        gracePeriodDays: selectedPlan?.gracePeriodDays ?? 7,
        status: newBiz.status,
      });
      setShowRegisterModal(false);
      setNewBiz({
        businessName: '',
        ownerName: '',
        ownerEmail: '',
        ownerPassword: '',
        phone: '',
        city: 'Nairobi',
        country: 'Kenya',
        currency: 'KES',
        planId: '',
        status: 'PENDING_APPROVAL',
      });
      await onRefresh();
      notify('ok', 'Business tenant registered with autonomous owner account and default branch.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlan.name.trim() || !newPlan.code.trim()) return;
    setBusy(true);
    try {
      await createSubscriptionPlan({
        ...newPlan,
        code: newPlan.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_'),
        active: true,
      });
      setNewPlan({
        name: '',
        code: '',
        billingCycle: 'MONTHLY',
        price: 7500,
        currency: 'KES',
        workstationLimit: 25,
        branchLimit: 2,
        userLimit: 8,
        gracePeriodDays: 7,
        reportingTier: 'ADVANCED',
        deviceControlEnabled: true,
      });
      await onRefresh();
      notify('ok', 'Subscription plan created and persisted.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to create subscription plan.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecordSubPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const t = tenants.find((item) => item.id === newSubPay.tenantId);
    if (!t) {
      notify('err', 'Select a registered business tenant.');
      return;
    }
    setBusy(true);
    try {
      await recordSubscriptionPayment({
        tenantId: t.id,
        tenantName: t.businessName,
        amount: Number(newSubPay.amount),
        currency: newSubPay.currency,
        method: newSubPay.method,
        reference: newSubPay.reference.trim() || `SUB-${Date.now().toString(36).toUpperCase()}`,
      });
      setNewSubPay({ tenantId: '', amount: 11500, currency: 'KES', method: 'MPESA', reference: '' });
      await onRefresh();
      notify('ok', `Subscription payment recorded for ${t.businessName} and subscription marked ACTIVE.`);
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Payment recording failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveTenantLimits = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLimitsTenant) return;
    setBusy(true);
    try {
      const plan = plans.find((p) => p.id === limitForm.planId);
      await updateTenantRecord(
        editingLimitsTenant.id,
        {
          workstationLimit: Number(limitForm.workstationLimit),
          branchLimit: Number(limitForm.branchLimit),
          ...(plan
            ? {
                planId: plan.id,
                planName: plan.name,
                monthlyFee: plan.billingCycle === 'ANNUAL' ? Math.round(plan.price / 12) : plan.price,
                gracePeriodDays: plan.gracePeriodDays,
              }
            : {}),
        },
        'TENANT_LIMITS_UPDATED',
        `Updated limits for ${editingLimitsTenant.businessName}: PCs=${limitForm.workstationLimit}, Branches=${limitForm.branchLimit}.`
      );
      setEditingLimitsTenant(null);
      await onRefresh();
      notify('ok', 'Tenant workstation and branch limits updated.');
    } catch (err) {
      notify('err', err instanceof Error ? err.message : 'Failed to update limits.');
    } finally {
      setBusy(false);
    }
  };

  const filteredTenants = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return tenants;
    return tenants.filter(
      (t) =>
        t.businessName.toLowerCase().includes(q) ||
        t.ownerName.toLowerCase().includes(q) ||
        (t.city || '').toLowerCase().includes(q)
    );
  }, [tenants, searchTerm]);

  const unreadNotifs = notifications.filter((n) => !n.read).length;
  const pendingTenants = tenants.filter((t) => t.status === 'PENDING_APPROVAL');

  return (
    <div className="flex min-h-[calc(100vh-56px)]">
      {/* Purple Sidebar */}
      <aside className="w-64 shrink-0 bg-[#3B0764] text-purple-100 border-r border-purple-800/80 flex flex-col">
        <div className="px-5 py-4 border-b border-purple-800/80">
          <p className="text-xs font-semibold text-green-300">Gadsa Systems</p>
          <p className="text-sm font-bold text-yellow-300 mt-0.5">Super Administrator Portal</p>
        </div>
        <nav className="flex-1 overflow-y-auto py-3 px-3 space-y-0.5">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const count =
              item.id === 'approvals'
                ? pendingTenants.length
                : item.id === 'notifications'
                  ? unreadNotifs
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-green-500 text-purple-950 font-semibold shadow-xs'
                    : 'text-purple-100 hover:bg-purple-800/80 hover:text-yellow-300'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </span>
                {count > 0 && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-purple-950 font-bold' : 'text-yellow-300'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="p-4 border-t border-purple-800/80 text-xs text-purple-200/90">
          <p className="font-semibold text-yellow-300">SaaS Governance Boundary</p>
          <p className="mt-1 leading-relaxed">
            Super Admin manages approvals, subscriptions, and platform settings only. Approved
            owners install agents, register PCs, and run attendant operations autonomously.
          </p>
        </div>
      </aside>

      {/* Main Content Viewport */}
      <main className="flex-1 min-w-0 p-6 lg:p-8 overflow-y-auto">
        <div className="max-w-7xl mx-auto space-y-6">
          {/* Context Header */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-purple-200/80">
            <div>
              <p className="text-xs font-medium text-purple-700">
                Gadsa Systems / Super Admin / {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
              </p>
              <h1 className="text-2xl font-bold text-purple-950 mt-1">
                {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
              </h1>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {tenants.length === 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onInitializeWorkspace();
                      notify('ok', 'Commercial multi-tenant dataset initialized in cloud database.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="px-4 py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg transition-colors whitespace-nowrap"
                >
                  Initialize Commercial Fleet
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowRegisterModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-yellow-300 bg-purple-800 hover:bg-purple-900 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Register Business
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => void onRefresh()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            </div>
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

          {/* 1. DASHBOARD */}
          {activeTab === 'dashboard' && (
            <div className="space-y-6">
              {tenants.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                  <Building2 className="w-10 h-10 text-purple-700 mx-auto mb-3" />
                  <h2 className="text-lg font-semibold text-slate-900">No Registered Businesses Yet</h2>
                  <p className="text-sm text-slate-600 max-w-md mx-auto mt-1 mb-5">
                    Your live Firestore database is ready. Register your first cyber cafe business manually or initialize a realistic 3-tenant commercial dataset to test all portals immediately.
                  </p>
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => void onInitializeWorkspace()}
                      className="px-4 py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
                    >
                      Initialize Commercial Fleet
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRegisterModal(true)}
                      className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
                    >
                      Register Manually
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* 11 Required Super Admin KPIs in clean structured grids */}
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    {[
                      { label: 'Total Registered Businesses', value: metrics.totalBusinesses, sub: `${metrics.pendingApprovals} new pending approval` },
                      { label: 'Active Businesses', value: metrics.activeBusinesses, sub: `${metrics.suspendedBusinesses} suspended tenants` },
                      { label: 'Total Registered Branches', value: metrics.totalBranches, sub: 'Isolated per tenant' },
                      { label: 'Monthly Subscription Revenue', value: `KES ${metrics.monthlyRevenue.toLocaleString()}`, sub: `${metrics.expiredSubscriptions} expired or grace` },
                      { label: 'Total Registered Computers', value: metrics.totalComputers, sub: 'Windows 10/11 agents' },
                      { label: 'Online Computers', value: metrics.onlineComputers, sub: 'Verified heartbeats' },
                      { label: 'Offline Computers', value: metrics.offlineComputers, sub: 'Local lock enforced' },
                      { label: 'Total Active Sessions', value: metrics.activeSessions, sub: 'Paid real-time timers' },
                    ].map((kpi) => (
                      <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-5">
                        <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                        <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                          {kpi.value}
                        </p>
                        <p className="text-xs text-slate-500 mt-1.5">{kpi.sub}</p>
                      </div>
                    ))}
                  </div>

                  {/* Charts */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6">
                      <h2 className="text-base font-semibold text-slate-900">Workstation Fleet Status by Business</h2>
                      <p className="text-xs text-slate-500 mt-0.5 mb-4">Online vs offline Windows agents across tenants</p>
                      <div className="h-64">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={fleetByTenantChart}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#475569' }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#475569' }} />
                            <Tooltip />
                            <Bar dataKey="online" name="Online PCs" fill="#2563EB" radius={[4, 4, 0, 0]} />
                            <Bar dataKey="offline" name="Offline PCs" fill="#94A3B8" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-6">
                      <h2 className="text-base font-semibold text-slate-900">Recurring Subscription Revenue by Plan</h2>
                      <p className="text-xs text-slate-500 mt-0.5 mb-4">Monthly recurring SaaS billing commitment (KES)</p>
                      <div className="h-64">
                        <ResponsiveContainer width="100%" height="100%">
                          <AreaChart data={revenueChartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="plan" tick={{ fontSize: 12, fill: '#475569' }} />
                            <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                            <Tooltip />
                            <Area type="monotone" dataKey="mrr" name="MRR (KES)" stroke="#0B1426" fill="#2563EB" fillOpacity={0.15} />
                          </AreaChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* 2. REGISTERED BUSINESSES */}
          {activeTab === 'businesses' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="relative w-full sm:w-80">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search business, owner, or city..."
                    className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-600/20 focus:border-purple-600"
                  />
                </div>
                <p className="text-xs text-slate-500 tabular-nums">{filteredTenants.length} businesses shown</p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Business & Location</th>
                      <th className="px-4 py-3 font-semibold">Owner Contact</th>
                      <th className="px-4 py-3 font-semibold">Plan & Limits</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredTenants.map((t) => {
                      const pcCount = allWorkstations.filter((w) => w.tenantId === t.id).length;
                      const brCount = allBranches.filter((b) => b.tenantId === t.id).length;
                      return (
                        <tr key={t.id} className="hover:bg-slate-50/80">
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-slate-900">{t.businessName}</p>
                            <p className="text-xs text-slate-500">
                              {t.city}, {t.country} · {t.slug}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            <p className="text-slate-800">{t.ownerName}</p>
                            <p className="text-xs text-slate-500">{t.ownerEmail}</p>
                          </td>
                          <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-slate-700">
                            <p className="font-sans font-medium text-slate-900">{t.planName}</p>
                            <p>
                              PCs {pcCount}/{t.workstationLimit} · Branches {brCount}/{t.branchLimit}
                            </p>
                          </td>
                          <td className="px-4 py-3.5">
                            <p
                              className={`text-xs font-semibold ${
                                t.status === 'ACTIVE'
                                  ? 'text-emerald-700'
                                  : t.status === 'SUSPENDED' || t.status === 'REJECTED'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {t.status}
                            </p>
                            <p className="text-xs text-slate-500">Sub: {t.subscriptionStatus}</p>
                          </td>
                          <td className="px-4 py-3.5 text-right space-x-2 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLimitsTenant(t);
                                setLimitForm({
                                  workstationLimit: t.workstationLimit,
                                  branchLimit: t.branchLimit,
                                  planId: t.planId || '',
                                });
                              }}
                              className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                            >
                              Configure Limits
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const nextStatus = t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
                                await updateTenantRecord(
                                  t.id,
                                  { status: nextStatus },
                                  nextStatus === 'SUSPENDED' ? 'TENANT_SUSPENDED' : 'TENANT_ACTIVATED',
                                  `${t.businessName} changed to ${nextStatus} by Super Admin.`
                                );
                                await onRefresh();
                                notify('ok', `${t.businessName} is now ${nextStatus}.`);
                              }}
                              className={`px-2.5 py-1.5 text-xs font-medium rounded-md ${
                                t.status === 'ACTIVE'
                                  ? 'text-red-700 hover:bg-red-50'
                                  : 'text-emerald-700 hover:bg-emerald-50'
                              }`}
                            >
                              {t.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. BUSINESS APPROVALS */}
          {activeTab === 'approvals' && (
            <div className="space-y-4">
              {pendingTenants.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-8 text-center">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
                  <p className="text-sm font-medium text-slate-900">All Business Registrations Reviewed</p>
                  <p className="text-xs text-slate-500 mt-1">There are no pending tenant approval requests.</p>
                </div>
              ) : (
                pendingTenants.map((t) => (
                  <div
                    key={t.id}
                    className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div>
                      <p className="text-base font-semibold text-slate-900">{t.businessName}</p>
                      <p className="text-sm text-slate-600 mt-0.5">
                        Owner: {t.ownerName} ({t.ownerEmail}) · {t.city}, {t.country}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                        Requested Plan: {t.planName} · Workstation Limit: {t.workstationLimit} · Branch Limit: {t.branchLimit}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await updateTenantRecord(
                            t.id,
                            { status: 'ACTIVE', subscriptionStatus: 'ACTIVE' },
                            'TENANT_APPROVED',
                            `Approved registration for ${t.businessName}.`
                          );
                          await onRefresh();
                          notify('ok', `Approved ${t.businessName}. Tenant can now enroll Windows workstations.`);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        Approve Business
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await updateTenantRecord(
                            t.id,
                            { status: 'REJECTED', rejectionReason: 'Incomplete KYC verification' },
                            'TENANT_REJECTED',
                            `Rejected registration for ${t.businessName}.`
                          );
                          await onRefresh();
                          notify('ok', `Rejected ${t.businessName}.`);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-red-700 bg-white border border-red-200 hover:bg-red-50 rounded-lg"
                      >
                        <XCircle className="w-4 h-4" />
                        Reject
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 4. SUBSCRIPTIONS */}
          {activeTab === 'subscriptions' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Tenant Business</th>
                      <th className="px-4 py-3 font-semibold">Assigned Plan</th>
                      <th className="px-4 py-3 font-semibold text-right">Monthly Fee</th>
                      <th className="px-4 py-3 font-semibold text-right">Grace Days</th>
                      <th className="px-4 py-3 font-semibold">Subscription State</th>
                      <th className="px-4 py-3 font-semibold text-right">Governance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {tenants.map((t) => (
                      <tr key={t.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3.5 font-medium text-slate-900">{t.businessName}</td>
                        <td className="px-4 py-3.5 text-slate-700">{t.planName}</td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums">
                          {t.currency || 'KES'} {(t.monthlyFee || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums">{t.gracePeriodDays ?? 7}d</td>
                        <td className="px-4 py-3.5">
                          <span
                            className={`text-xs font-semibold ${
                              t.subscriptionStatus === 'ACTIVE'
                                ? 'text-emerald-700'
                                : t.subscriptionStatus === 'EXPIRED'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                            }`}
                          >
                            {t.subscriptionStatus}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={async () => {
                              await updateTenantRecord(
                                t.id,
                                { subscriptionStatus: 'GRACE_PERIOD', gracePeriodDays: (t.gracePeriodDays ?? 7) + 7 },
                                'SUBSCRIPTION_GRACE_EXTENDED',
                                `Extended grace period by 7 days for ${t.businessName}.`
                              );
                              await onRefresh();
                              notify('ok', `Extended grace period for ${t.businessName}.`);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-purple-700 hover:bg-purple-50 rounded"
                          >
                            +7d Grace
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await updateTenantRecord(
                                t.id,
                                { subscriptionStatus: 'ACTIVE', status: 'ACTIVE' },
                                'SUBSCRIPTION_ACTIVATED',
                                `Marked subscription ACTIVE for ${t.businessName}.`
                              );
                              await onRefresh();
                              notify('ok', `Subscription activated for ${t.businessName}.`);
                            }}
                            className="px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 rounded"
                          >
                            Mark Active
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. SUBSCRIPTION PLANS */}
          {activeTab === 'plans' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Plan</th>
                      <th className="px-4 py-3 font-semibold">Cadence</th>
                      <th className="px-4 py-3 font-semibold text-right">Price</th>
                      <th className="px-4 py-3 font-semibold">Quotas (PC / Br / Users)</th>
                      <th className="px-4 py-3 font-semibold">Capabilities</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {plans.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3.5">
                          <p className="font-semibold text-slate-900">{p.name}</p>
                          <p className="text-xs font-mono text-slate-500">{p.code}</p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-700">{p.billingCycle}</td>
                        <td className="px-4 py-3.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {p.currency} {p.price.toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-slate-700">
                          {p.workstationLimit} PCs · {p.branchLimit} Br · {p.userLimit} Staff · {p.gracePeriodDays}d grace
                        </td>
                        <td className="px-4 py-3.5 text-xs text-slate-600">
                          {p.reportingTier || 'BASIC'} Reports · {p.deviceControlEnabled ? 'Agent Control' : 'Timer Only'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form onSubmit={handleCreatePlan} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h3 className="text-base font-semibold text-slate-900">Create Subscription Plan</h3>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Plan Name</label>
                  <input
                    required
                    value={newPlan.name}
                    onChange={(e) => setNewPlan({ ...newPlan, name: e.target.value })}
                    placeholder="e.g. Growth Cyber Monthly"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Code</label>
                    <input
                      required
                      value={newPlan.code}
                      onChange={(e) => setNewPlan({ ...newPlan, code: e.target.value })}
                      placeholder="GROWTH_MO"
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Cycle</label>
                    <select
                      value={newPlan.billingCycle}
                      onChange={(e) =>
                        setNewPlan({ ...newPlan, billingCycle: e.target.value as 'MONTHLY' | 'ANNUAL' })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="MONTHLY">Monthly</option>
                      <option value="ANNUAL">Annual</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Price (KES)</label>
                    <input
                      type="number"
                      min={0}
                      value={newPlan.price}
                      onChange={(e) => setNewPlan({ ...newPlan, price: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Grace Period (Days)</label>
                    <input
                      type="number"
                      min={0}
                      value={newPlan.gracePeriodDays}
                      onChange={(e) => setNewPlan({ ...newPlan, gracePeriodDays: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">PC Limit</label>
                    <input
                      type="number"
                      min={1}
                      value={newPlan.workstationLimit}
                      onChange={(e) => setNewPlan({ ...newPlan, workstationLimit: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Branches</label>
                    <input
                      type="number"
                      min={1}
                      value={newPlan.branchLimit}
                      onChange={(e) => setNewPlan({ ...newPlan, branchLimit: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Users</label>
                    <input
                      type="number"
                      min={1}
                      value={newPlan.userLimit}
                      onChange={(e) => setNewPlan({ ...newPlan, userLimit: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg transition-colors"
                >
                  Save Subscription Plan
                </button>
              </form>
            </div>
          )}

          {/* 6. SUBSCRIPTION PAYMENTS */}
          {activeTab === 'payments' && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Tenant</th>
                      <th className="px-4 py-3 font-semibold">Method & Reference</th>
                      <th className="px-4 py-3 font-semibold text-right">Amount</th>
                      <th className="px-4 py-3 font-semibold">Date</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {subscriptionPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-4 py-3 font-medium text-slate-900">{p.tenantName || p.tenantId}</td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-600">
                          {p.method} · {p.reference || 'N/A'}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {p.currency} {p.amount.toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-slate-500">
                          {(p.recordedAt || '').slice(0, 16).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold text-emerald-700">{p.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <form onSubmit={handleRecordSubPayment} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <h3 className="text-base font-semibold text-slate-900">Record SaaS Payment</h3>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Business Tenant</label>
                  <select
                    required
                    value={newSubPay.tenantId}
                    onChange={(e) => setNewSubPay({ ...newSubPay, tenantId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Select business...</option>
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.businessName}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Amount (KES)</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={newSubPay.amount}
                      onChange={(e) => setNewSubPay({ ...newSubPay, amount: Number(e.target.value) })}
                      className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                    <select
                      value={newSubPay.method}
                      onChange={(e) =>
                        setNewSubPay({ ...newSubPay, method: e.target.value as PaymentRecord['method'] })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="MPESA">M-PESA</option>
                      <option value="PAYBILL">Paybill</option>
                      <option value="TILL">Till</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="CASH">Cash</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Receipt / M-PESA Code</label>
                  <input
                    value={newSubPay.reference}
                    onChange={(e) => setNewSubPay({ ...newSubPay, reference: e.target.value })}
                    placeholder="e.g. SHK8921PLQ"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full py-2.5 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
                >
                  Record & Activate Subscription
                </button>
              </form>
            </div>
          )}

          {/* 7. BRANCH MANAGEMENT */}
          {activeTab === 'branches' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Branch Name & Code</th>
                    <th className="px-4 py-3 font-semibold">Business Tenant</th>
                    <th className="px-4 py-3 font-semibold">Manager</th>
                    <th className="px-4 py-3 font-semibold text-right">PC Capacity</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {allBranches.map((b) => {
                    const parent = tenants.find((t) => t.id === b.tenantId);
                    return (
                      <tr key={b.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">{b.name}</p>
                          <p className="text-xs font-mono text-slate-500">{b.code} · {b.address}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{parent?.businessName || b.tenantId}</td>
                        <td className="px-4 py-3 text-slate-700">{b.managerName || 'Assigned Owner'}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">{b.workstationCapacity || 20}</td>
                        <td className="px-4 py-3 text-xs font-semibold text-emerald-700">{b.status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 8. REGISTERED WORKSTATIONS */}
          {activeTab === 'workstations' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Workstation & Device UID</th>
                    <th className="px-4 py-3 font-semibold">Business Tenant</th>
                    <th className="px-4 py-3 font-semibold">OS & Agent</th>
                    <th className="px-4 py-3 font-semibold">Connectivity</th>
                    <th className="px-4 py-3 font-semibold">Lock Enforcement</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {allWorkstations.map((w) => {
                    const parent = tenants.find((t) => t.id === w.tenantId);
                    return (
                      <tr key={w.id}>
                        <td className="px-4 py-3">
                          <p className="font-semibold text-slate-900">#{w.computerNumber} {w.name}</p>
                          <p className="text-xs font-mono text-slate-500">{w.deviceUid}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-700">{parent?.businessName || w.tenantId}</td>
                        <td className="px-4 py-3 text-xs text-slate-600 font-mono">
                          {w.osVersion || 'Windows 11 Pro'} · v{w.agentVersion || '1.4.2'}
                        </td>
                        <td className="px-4 py-3 text-xs font-semibold">
                          <span className={w.online ? 'text-emerald-700' : 'text-slate-500'}>
                            {w.online ? 'Online' : 'Offline'}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-xs font-mono font-semibold text-slate-800">{w.lockState}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* 9. PLATFORM REVENUE */}
          {activeTab === 'revenue' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Monthly Recurring Revenue (MRR)</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                    KES {metrics.monthlyRevenue.toLocaleString()}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Annualized Run Rate (ARR)</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                    KES {(metrics.monthlyRevenue * 12).toLocaleString()}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs font-medium text-slate-500">Total Collected Subscription Receipts</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-2">
                    KES {metrics.totalCollected.toLocaleString()}
                  </p>
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <h2 className="text-base font-semibold text-slate-900 mb-4">Revenue Distribution Across Plans</h2>
                <div className="h-72">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={revenueChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="plan" tick={{ fontSize: 12, fill: '#475569' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#475569' }} />
                      <Tooltip />
                      <Bar dataKey="mrr" name="MRR (KES)" fill="#2563EB" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {/* 10. SYSTEM MONITORING */}
          {activeTab === 'monitoring' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Live WebSocket Agents</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {gatewayStats?.connectedWsAgents ?? 0}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Replay Attacks Blocked</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {gatewayStats?.replayAttacksBlocked ?? 0}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Commands Succeeded</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {gatewayStats?.commandBreakdown?.Succeeded ?? 0}
                  </p>
                </div>
                <div className="bg-white border border-slate-200 rounded-xl p-5">
                  <p className="text-xs text-slate-500">Commands Pending / Expired</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                    {(gatewayStats?.commandBreakdown?.Pending ?? 0) + (gatewayStats?.commandBreakdown?.Expired ?? 0)}
                  </p>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-base font-semibold text-slate-900">Central Control Engine — Live Command Queue</h2>
                  <button
                    type="button"
                    onClick={() => backendApi.getMonitoringSummary().then(setGatewayStats)}
                    className="text-xs font-medium text-purple-700 hover:underline"
                  >
                    Poll Gateway
                  </button>
                </div>
                {gatewayStats && gatewayStats.recentCommands.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs text-left font-mono">
                      <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-3 py-2">Command ID</th>
                          <th className="px-3 py-2">Device UID</th>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2">Lifecycle Status</th>
                          <th className="px-3 py-2">HMAC Signature</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {gatewayStats.recentCommands.map((c) => (
                          <tr key={c.commandId}>
                            <td className="px-3 py-2">{c.commandId}</td>
                            <td className="px-3 py-2">{c.deviceUid}</td>
                            <td className="px-3 py-2 font-semibold">{c.commandType}</td>
                            <td className="px-3 py-2">{c.status}</td>
                            <td className="px-3 py-2 text-slate-500">{c.signature.slice(0, 18)}…</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">
                    No commands dispatched to the live WebSocket control engine yet. Dispatch a command from the Business Owner Control Centre or connect the Workstation Agent Console to inspect real-time delivery and ACKs.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* 11. TECHNICAL SUPPORT (PURPOSE-LIMITED AUDITED DIAGNOSTICS) */}
          {activeTab === 'support' && (
            <div className="space-y-6">
              <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 flex items-start gap-3">
                <Lock className="w-5 h-5 text-purple-700 shrink-0 mt-0.5" />
                <div className="text-sm text-purple-950">
                  <p className="font-semibold">Zero-Trust Privacy & Purpose-Limited Support Enforcement</p>
                  <p className="text-xs text-purple-900 mt-1">
                    Super Admins never inherit access to customer passwords, private customer PII, or live customer screens. Enabling diagnostic telemetry requires a linked support ticket, explicit scope (`AGENT_TELEMETRY_ONLY` or `COMMAND_QUEUE_ONLY`), and written justification recorded in the immutable audit ledger.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 space-y-4">
                  {tickets.map((tkt) => {
                    const draft = diagDraft[tkt.id] || {
                      scope: tkt.diagnosticScope || 'NONE',
                      justification: tkt.diagnosticJustification || '',
                    };
                    return (
                      <div key={tkt.id} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="font-semibold text-slate-900">{tkt.subject}</p>
                            <p className="text-xs text-slate-500 mt-0.5">
                              {tkt.tenantName} · Priority: {tkt.priority} · Status: {tkt.status}
                            </p>
                          </div>
                          <select
                            value={tkt.status}
                            onChange={async (e) => {
                              await updateSupportTicketDiagnostics(tkt.id, tkt.tenantId, {
                                status: e.target.value as SupportTicket['status'],
                              });
                              await onRefresh();
                              notify('ok', `Ticket status updated to ${e.target.value}.`);
                            }}
                            className="text-xs border border-slate-200 rounded-md px-2 py-1 bg-white"
                          >
                            <option value="OPEN">OPEN</option>
                            <option value="IN_PROGRESS">IN_PROGRESS</option>
                            <option value="RESOLVED">RESOLVED</option>
                            <option value="CLOSED">CLOSED</option>
                          </select>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                          <select
                            value={draft.scope}
                            onChange={(e) =>
                              setDiagDraft({
                                ...diagDraft,
                                [tkt.id]: {
                                  ...draft,
                                  scope: e.target.value as SupportTicket['diagnosticScope'],
                                },
                              })
                            }
                            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
                          >
                            <option value="NONE">Diagnostic Scope: NONE</option>
                            <option value="AGENT_TELEMETRY_ONLY">AGENT_TELEMETRY_ONLY</option>
                            <option value="COMMAND_QUEUE_ONLY">COMMAND_QUEUE_ONLY</option>
                          </select>
                          <input
                            value={draft.justification}
                            onChange={(e) =>
                              setDiagDraft({
                                ...diagDraft,
                                [tkt.id]: { ...draft, justification: e.target.value },
                              })
                            }
                            placeholder="Audited justification for diagnostic access..."
                            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              if (draft.scope !== 'NONE' && draft.justification.trim().length < 8) {
                                notify('err', 'Provide a written justification (min 8 chars) before enabling diagnostics.');
                                return;
                              }
                              await updateSupportTicketDiagnostics(tkt.id, tkt.tenantId, {
                                diagnosticScope: draft.scope,
                                diagnosticJustification: draft.justification.trim(),
                              });
                              await onRefresh();
                              notify('ok', 'Purpose-limited diagnostic grant logged to immutable audit trail.');
                            }}
                            className="text-xs font-medium text-yellow-300 bg-purple-800 hover:bg-purple-900 rounded-lg px-3 py-2"
                          >
                            Save Audited Scope
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const tenant = tenants.find((t) => t.id === newTicket.tenantId);
                    if (!tenant || !newTicket.subject.trim()) return;
                    await createSupportTicket({
                      tenantId: tenant.id,
                      tenantName: tenant.businessName,
                      subject: newTicket.subject.trim(),
                      priority: newTicket.priority,
                      status: 'OPEN',
                      diagnosticScope: 'NONE',
                    });
                    setNewTicket({ tenantId: '', subject: '', priority: 'MEDIUM' });
                    await onRefresh();
                    notify('ok', 'Support ticket logged.');
                  }}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit"
                >
                  <h3 className="text-base font-semibold text-slate-900">Open Support Ticket</h3>
                  <select
                    required
                    value={newTicket.tenantId}
                    onChange={(e) => setNewTicket({ ...newTicket, tenantId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">Select tenant...</option>
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>{t.businessName}</option>
                    ))}
                  </select>
                  <input
                    required
                    value={newTicket.subject}
                    onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })}
                    placeholder="Issue summary..."
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                  <select
                    value={newTicket.priority}
                    onChange={(e) =>
                      setNewTicket({ ...newTicket, priority: e.target.value as SupportTicket['priority'] })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="LOW">Low</option>
                    <option value="MEDIUM">Medium</option>
                    <option value="HIGH">High</option>
                    <option value="URGENT">Urgent</option>
                  </select>
                  <button
                    type="submit"
                    className="w-full py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
                  >
                    Create Support Ticket
                  </button>
                </form>
              </div>
            </div>
          )}

          {/* 12. NOTIFICATIONS */}
          {activeTab === 'notifications' && (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {notifications.length === 0 ? (
                <p className="p-6 text-sm text-slate-500">No platform notifications recorded.</p>
              ) : (
                notifications.map((n) => (
                  <div key={n.id} className="p-4 flex items-start justify-between gap-4">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {n.title}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          · {n.category} · {n.severity}
                        </span>
                      </p>
                      <p className="text-sm text-slate-600 mt-0.5">{n.message}</p>
                    </div>
                    {!n.read ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await markNotificationRead(n.id);
                          await onRefresh();
                        }}
                        className="text-xs font-medium text-purple-700 hover:underline whitespace-nowrap"
                      >
                        Mark Read
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">Acknowledged</span>
                    )}
                  </div>
                ))
              )}
            </div>
          )}

          {/* 13. SECURITY & AUDIT LOGS */}
          {activeTab === 'audit' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Timestamp</th>
                      <th className="px-4 py-3 font-semibold">Actor</th>
                      <th className="px-4 py-3 font-semibold">Action</th>
                      <th className="px-4 py-3 font-semibold">Severity</th>
                      <th className="px-4 py-3 font-semibold">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="px-4 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          {(log.timestamp || '').slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-3 text-slate-700">
                          {log.actorEmail || log.actorUid} ({log.actorRole})
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-slate-900">{log.action}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`font-semibold ${
                              log.severity === 'CRITICAL'
                                ? 'text-red-700'
                                : log.severity === 'WARNING'
                                  ? 'text-amber-700'
                                  : 'text-slate-600'
                            }`}
                          >
                            {log.severity}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-600">{log.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 14. PLATFORM SETTINGS */}
          {activeTab === 'settings' && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                try {
                  const { id: _ignore, ...rest } = settingsDraft;
                  await savePlatformSettings(rest);
                  await onRefresh();
                  notify('ok', 'Global Gadsa Systems platform settings persisted.');
                } catch (err) {
                  notify('err', err instanceof Error ? err.message : 'Failed to save settings.');
                } finally {
                  setBusy(false);
                }
              }}
              className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-5"
            >
              <div className="flex items-center gap-2.5 text-slate-900">
                <ShieldCheck className="w-5 h-5 text-purple-700" />
                <h2 className="text-base font-semibold">Global Security & Command Governance</h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Platform Display Name</label>
                  <input
                    value={settingsDraft.platformName}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, platformName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Minimum Windows Agent Version</label>
                  <input
                    value={settingsDraft.minAgentVersion}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, minAgentVersion: e.target.value })}
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Default Subscription Grace (Days)</label>
                  <input
                    type="number"
                    min={0}
                    value={settingsDraft.defaultGracePeriodDays}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, defaultGracePeriodDays: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Command Expiry TTL (Seconds)</label>
                  <input
                    type="number"
                    min={15}
                    value={settingsDraft.commandExpirySeconds}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, commandExpirySeconds: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">HMAC Replay Window (Seconds)</label>
                  <input
                    type="number"
                    min={60}
                    value={settingsDraft.replayWindowSeconds}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, replayWindowSeconds: Number(e.target.value) })
                    }
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Support Escalation Email</label>
                  <input
                    value={settingsDraft.supportEmail || ''}
                    onChange={(e) => setSettingsDraft({ ...settingsDraft, supportEmail: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="px-5 py-2.5 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
              >
                Save Platform Settings
              </button>
            </form>
          )}
        </div>
      </main>

      {/* Register Business Modal */}
      {showRegisterModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleRegisterBusiness}
            className="bg-white rounded-xl border border-slate-200 max-w-lg w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Register New Cyber Cafe Business</h3>
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                className="text-sm text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Business Name</label>
                <input
                  required
                  value={newBiz.businessName}
                  onChange={(e) => setNewBiz({ ...newBiz, businessName: e.target.value })}
                  placeholder="e.g. Eldoret Horizon Cyber Cafe"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Owner Full Name</label>
                <input
                  required
                  value={newBiz.ownerName}
                  onChange={(e) => setNewBiz({ ...newBiz, ownerName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Owner Email</label>
                <input
                  type="email"
                  required
                  value={newBiz.ownerEmail}
                  onChange={(e) => setNewBiz({ ...newBiz, ownerEmail: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Business Owner Initial Password (min 8 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newBiz.ownerPassword}
                  onChange={(e) => setNewBiz({ ...newBiz, ownerPassword: e.target.value })}
                  placeholder="Set owner login password for autonomous portal access"
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                <input
                  value={newBiz.phone}
                  onChange={(e) => setNewBiz({ ...newBiz, phone: e.target.value })}
                  placeholder="+254 7..."
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">City</label>
                <input
                  value={newBiz.city}
                  onChange={(e) => setNewBiz({ ...newBiz, city: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subscription Plan</label>
                <select
                  value={newBiz.planId}
                  onChange={(e) => setNewBiz({ ...newBiz, planId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.workstationLimit} PCs)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Initial Status</label>
                <select
                  value={newBiz.status}
                  onChange={(e) => setNewBiz({ ...newBiz, status: e.target.value as Tenant['status'] })}
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
                >
                  <option value="PENDING_APPROVAL">Pending Approval Queue</option>
                  <option value="ACTIVE">Approve & Activate Immediately</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRegisterModal(false)}
                className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
              >
                Register Tenant
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Configure Tenant Limits Modal */}
      {editingLimitsTenant && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveTenantLimits}
            className="bg-white rounded-xl border border-slate-200 max-w-md w-full p-6 space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900">
              Configure Quotas — {editingLimitsTenant.businessName}
            </h3>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Plan</label>
              <select
                value={limitForm.planId}
                onChange={(e) => setLimitForm({ ...limitForm, planId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Workstation Limit</label>
                <input
                  type="number"
                  min={1}
                  value={limitForm.workstationLimit}
                  onChange={(e) => setLimitForm({ ...limitForm, workstationLimit: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Branch Limit</label>
                <input
                  type="number"
                  min={1}
                  value={limitForm.branchLimit}
                  onChange={(e) => setLimitForm({ ...limitForm, branchLimit: Number(e.target.value) })}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingLimitsTenant(null)}
                className="px-4 py-2 text-sm text-slate-700 border border-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
              >
                Save Quotas
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
