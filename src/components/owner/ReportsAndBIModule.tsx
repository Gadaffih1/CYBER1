import React, { useMemo, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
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
  Customer,
  ExpenseRecord,
  PaymentRecord,
  SessionRecord,
  Tenant,
  Workstation,
  WorkstationCommand,
} from '../../types/domain';
import {
  exportPrintableReport,
  exportRowsToCsv,
  exportRowsToExcel,
} from '../../services/reportExporter';

const REPORT_TYPES = [
  { id: 'daily_rev', label: '1. Daily Revenue' },
  { id: 'weekly_rev', label: '2. Weekly Revenue' },
  { id: 'monthly_rev', label: '3. Monthly Revenue' },
  { id: 'annual_rev', label: '4. Annual Revenue' },
  { id: 'by_workstation', label: '5. Revenue by Workstation' },
  { id: 'by_branch', label: '6. Revenue by Branch' },
  { id: 'by_attendant', label: '7. Revenue by Attendant' },
  { id: 'session_history', label: '8. Session History' },
  { id: 'customer_history', label: '9. Customer History' },
  { id: 'utilisation', label: '10. Computer Utilisation' },
  { id: 'idle_time', label: '11. Computer Idle Time' },
  { id: 'online_history', label: '12. Online / Offline History' },
  { id: 'payment_recon', label: '13. Payment Reconciliation' },
  { id: 'expenses', label: '14. Expense Reports' },
  { id: 'pnl', label: '15. Profit & Loss' },
  { id: 'subscription', label: '16. Subscription History' },
  { id: 'commands', label: '17. Device Command History' },
  { id: 'audit', label: '18. Security & Audit Reports' },
] as const;

type ReportId = (typeof REPORT_TYPES)[number]['id'];

interface Props {
  tenant: Tenant;
  branches: Branch[];
  workstations: Workstation[];
  sessions: SessionRecord[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  customers: Customer[];
  commands: WorkstationCommand[];
  auditLogs: AuditLog[];
}

export const ReportsAndBIModule: React.FC<Props> = ({
  tenant,
  branches,
  workstations,
  sessions,
  payments,
  expenses,
  customers,
  commands,
  auditLogs,
}) => {
  const [selectedReport, setSelectedReport] = useState<ReportId>('daily_rev');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [branchFilter, setBranchFilter] = useState('ALL');
  const [wsFilter, setWsFilter] = useState('ALL');
  const [attendantFilter, setAttendantFilter] = useState('ALL');
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [customerFilter, setCustomerFilter] = useState('ALL');

  const currency = tenant.currency || 'KES';

  const attendants = useMemo(() => {
    const names = new Set<string>();
    sessions.forEach((s) => s.attendantName && names.add(s.attendantName));
    payments.forEach((p) => p.attendantName && names.add(p.attendantName));
    return Array.from(names);
  }, [sessions, payments]);

  const inDateRange = (iso?: string) => {
    if (!iso) return true;
    const d = iso.slice(0, 10);
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  };

  const filteredSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          inDateRange(s.startedAt) &&
          (branchFilter === 'ALL' || s.branchId === branchFilter) &&
          (wsFilter === 'ALL' || s.workstationId === wsFilter) &&
          (attendantFilter === 'ALL' || s.attendantName === attendantFilter) &&
          (methodFilter === 'ALL' || s.paymentMethod === methodFilter) &&
          (statusFilter === 'ALL' || s.status === statusFilter) &&
          (customerFilter === 'ALL' || (s.customerName || 'Walk-in Customer') === customerFilter)
      ),
    [sessions, dateFrom, dateTo, branchFilter, wsFilter, attendantFilter, methodFilter, statusFilter, customerFilter]
  );

  const filteredPayments = useMemo(
    () =>
      payments.filter(
        (p) =>
          inDateRange(p.recordedAt) &&
          (branchFilter === 'ALL' || !p.branchId || p.branchId === branchFilter) &&
          (wsFilter === 'ALL' || !p.workstationId || p.workstationId === wsFilter) &&
          (attendantFilter === 'ALL' || p.attendantName === attendantFilter) &&
          (methodFilter === 'ALL' || p.method === methodFilter) &&
          (customerFilter === 'ALL' || (p.customerName || 'Walk-in Customer') === customerFilter)
      ),
    [payments, dateFrom, dateTo, branchFilter, wsFilter, attendantFilter, methodFilter, customerFilter]
  );

  const filteredExpenses = useMemo(
    () =>
      expenses.filter(
        (e) =>
          inDateRange(e.incurredDate) &&
          (branchFilter === 'ALL' || !e.branchId || e.branchId === branchFilter)
      ),
    [expenses, dateFrom, dateTo, branchFilter]
  );

  // Core BI Analytics (All 8 requested metrics)
  const analytics = useMemo(() => {
    const pcCount = Math.max(1, workstations.length);
    const operatingHoursPerDay = 14;
    const totalAvailableHours = pcCount * operatingHoursPerDay;
    const totalBillableMinutes = filteredSessions.reduce((acc, s) => acc + s.allocatedMinutes, 0);
    const totalBillableHours = Number((totalBillableMinutes / 60).toFixed(2));
    const totalOccupiedHours = Number(
      (
        filteredSessions.reduce(
          (acc, s) => acc + Math.max(1, s.allocatedMinutes - Math.floor((s.remainingSeconds || 0) / 60)),
          0
        ) / 60
      ).toFixed(2)
    );
    const avgSessionMinutes =
      filteredSessions.length > 0 ? Math.round(totalBillableMinutes / filteredSessions.length) : 0;
    const totalRevenue = filteredPayments
      .filter((p) => p.status === 'COMPLETED')
      .reduce((acc, p) => acc + p.amount, 0);
    const totalExpense = filteredExpenses.reduce((acc, e) => acc + e.amount, 0);
    const avgRevenuePerWs = Number((totalRevenue / pcCount).toFixed(2));
    const utilisationPct = Math.min(100, Number(((totalBillableHours / totalAvailableHours) * 100).toFixed(1)));

    // Peak usage hour bucket
    const hourCounts = new Map<string, number>();
    filteredSessions.forEach((s) => {
      const hr = (s.startedAt || '').slice(11, 13) || '12';
      const label = `${hr}:00`;
      hourCounts.set(label, (hourCounts.get(label) || 0) + 1);
    });
    const peakEntry = Array.from(hourCounts.entries()).sort((a, b) => b[1] - a[1])[0];

    return {
      totalAvailableHours,
      totalOccupiedHours,
      totalBillableHours,
      avgSessionMinutes,
      avgRevenuePerWs,
      utilisationPct,
      peakPeriod: peakEntry ? `${peakEntry[0]} (${peakEntry[1]} sessions)` : 'No sessions yet',
      totalRevenue,
      totalExpense,
      netProfit: totalRevenue - totalExpense,
    };
  }, [workstations, filteredSessions, filteredPayments, filteredExpenses]);

  // Build tabular dataset dynamically for the selected report (1–18)
  const reportTable = useMemo<{
    title: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  }>(() => {
    const byDate = (sliceLen: number) => {
      const map = new Map<string, { count: number; total: number }>();
      filteredPayments
        .filter((p) => p.status === 'COMPLETED')
        .forEach((p) => {
          const key = (p.recordedAt || new Date().toISOString()).slice(0, sliceLen);
          const cur = map.get(key) || { count: 0, total: 0 };
          cur.count += 1;
          cur.total += p.amount;
          map.set(key, cur);
        });
      return Array.from(map.entries()).map(([period, v]) => [period, v.count, Number(v.total.toFixed(2))]);
    };

    switch (selectedReport) {
      case 'daily_rev':
        return { title: 'Daily Revenue Report', headers: ['Date', 'Transactions', `Revenue (${currency})`], rows: byDate(10) };
      case 'weekly_rev':
        return {
          title: 'Weekly Revenue Summary',
          headers: ['Period (Date)', 'Completed Payments', `Total (${currency})`],
          rows: byDate(10),
        };
      case 'monthly_rev':
        return { title: 'Monthly Revenue Report', headers: ['Month (YYYY-MM)', 'Transactions', `Revenue (${currency})`], rows: byDate(7) };
      case 'annual_rev':
        return { title: 'Annual Revenue Report', headers: ['Year', 'Transactions', `Revenue (${currency})`], rows: byDate(4) };
      case 'by_workstation':
        return {
          title: 'Revenue by Workstation',
          headers: ['Workstation', 'Device UID', 'Sessions', 'Billable Mins', `Revenue (${currency})`],
          rows: workstations.map((w) => {
            const wsSessions = filteredSessions.filter((s) => s.workstationId === w.id);
            return [
              `#${w.computerNumber} ${w.name}`,
              w.deviceUid,
              wsSessions.length,
              wsSessions.reduce((a, s) => a + s.allocatedMinutes, 0),
              wsSessions.reduce((a, s) => a + s.amountCharged, 0),
            ];
          }),
        };
      case 'by_branch':
        return {
          title: 'Revenue by Branch',
          headers: ['Branch', 'Code', 'Sessions', `Revenue (${currency})`],
          rows: branches.map((b) => {
            const bSessions = filteredSessions.filter((s) => s.branchId === b.id);
            return [b.name, b.code, bSessions.length, bSessions.reduce((a, s) => a + s.amountCharged, 0)];
          }),
        };
      case 'by_attendant':
        return {
          title: 'Revenue by Attendant',
          headers: ['Attendant', 'Sessions Started', `Revenue Collected (${currency})`],
          rows: attendants.map((name) => {
            const aPay = filteredPayments.filter((p) => p.attendantName === name && p.status === 'COMPLETED');
            return [name, aPay.length, aPay.reduce((a, p) => a + p.amount, 0)];
          }),
        };
      case 'session_history':
        return {
          title: 'Session History',
          headers: ['Started At', 'Workstation', 'Customer', 'Minutes', 'Method', `Charge (${currency})`, 'Status'],
          rows: filteredSessions.map((s) => [
            (s.startedAt || '').slice(0, 16).replace('T', ' '),
            s.workstationName || s.workstationId,
            s.customerName || 'Walk-in',
            s.allocatedMinutes,
            s.paymentMethod,
            s.amountCharged,
            s.status,
          ]),
        };
      case 'customer_history':
        return {
          title: 'Customer History & Balances',
          headers: ['Customer', 'Membership Code', 'Sessions', `Prepaid (${currency})`, `Outstanding (${currency})`, 'Status'],
          rows: customers.map((c) => [
            c.fullName,
            c.membershipCode || '-',
            c.totalSessions || 0,
            c.prepaidBalance,
            c.outstandingBalance,
            c.status,
          ]),
        };
      case 'utilisation':
        return {
          title: 'Computer Utilisation',
          headers: ['Workstation', 'Billable Hrs', 'Capacity Hrs/Day', 'Utilisation %'],
          rows: workstations.map((w) => {
            const hrs = filteredSessions
              .filter((s) => s.workstationId === w.id)
              .reduce((a, s) => a + s.allocatedMinutes / 60, 0);
            return [
              `#${w.computerNumber} ${w.name}`,
              Number(hrs.toFixed(2)),
              14,
              `${Math.min(100, (hrs / 14) * 100).toFixed(1)}%`,
            ];
          }),
        };
      case 'idle_time':
        return {
          title: 'Computer Idle Time Analysis',
          headers: ['Workstation', 'Occupied Hrs', 'Idle Hrs (14h Shift)', 'Current Lock State'],
          rows: workstations.map((w) => {
            const hrs = filteredSessions
              .filter((s) => s.workstationId === w.id)
              .reduce((a, s) => a + s.allocatedMinutes / 60, 0);
            return [
              `#${w.computerNumber} ${w.name}`,
              Number(hrs.toFixed(2)),
              Number(Math.max(0, 14 - hrs).toFixed(2)),
              w.lockState,
            ];
          }),
        };
      case 'online_history':
        return {
          title: 'Online / Offline Workstation Telemetry',
          headers: ['Workstation', 'Device UID', 'Status', 'OS & Agent', 'Last Heartbeat'],
          rows: workstations.map((w) => [
            `#${w.computerNumber} ${w.name}`,
            w.deviceUid,
            w.online ? 'ONLINE' : 'OFFLINE',
            `${w.osVersion || 'Windows'} (v${w.agentVersion || '1.4.2'})`,
            (w.lastHeartbeatAt || '').slice(0, 19).replace('T', ' '),
          ]),
        };
      case 'payment_recon': {
        const methods = ['CASH', 'MPESA', 'PAYBILL', 'TILL', 'PREPAID', 'COMPLIMENTARY', 'OTHER'];
        return {
          title: 'Cash & M-PESA Payment Reconciliation',
          headers: ['Payment Method', 'Transaction Count', `Reconciled Total (${currency})`],
          rows: methods.map((m) => {
            const subset = filteredPayments.filter((p) => p.method === m && p.status === 'COMPLETED');
            return [m, subset.length, subset.reduce((a, p) => a + p.amount, 0)];
          }),
        };
      }
      case 'expenses':
        return {
          title: 'Operating Expenses Report',
          headers: ['Date', 'Category', 'Description', 'Method', `Amount (${currency})`],
          rows: filteredExpenses.map((e) => [
            e.incurredDate,
            e.category,
            e.description,
            e.paymentMethod || '-',
            e.amount,
          ]),
        };
      case 'pnl':
        return {
          title: 'Profit & Loss Statement',
          headers: ['Line Item', `Amount (${currency})`],
          rows: [
            ['Gross Session & Top-up Revenue', analytics.totalRevenue],
            ['Total Operating Expenses', -analytics.totalExpense],
            ['Net Operating Profit / (Loss)', analytics.netProfit],
            [
              'Outstanding Customer Receivables',
              customers.reduce((a, c) => a + c.outstandingBalance, 0),
            ],
          ],
        };
      case 'subscription':
        return {
          title: 'Business SaaS Subscription History',
          headers: ['Plan', 'Status', 'Workstation Quota', 'Branch Quota', `Monthly Fee (${currency})`],
          rows: [
            [
              tenant.planName || 'Standard',
              tenant.subscriptionStatus,
              tenant.workstationLimit,
              tenant.branchLimit,
              tenant.monthlyFee || 0,
            ],
          ],
        };
      case 'commands':
        return {
          title: 'Device Remote Command History',
          headers: ['Created', 'Command ID', 'Device UID', 'Command', 'Status', 'Operator'],
          rows: commands.map((c) => [
            (c.createdAt || '').slice(0, 19).replace('T', ' '),
            c.commandId,
            c.deviceUid,
            c.commandType,
            c.status,
            c.requestedByName || c.requestedByUid,
          ]),
        };
      case 'audit':
        return {
          title: 'Security & Audit Trail Report',
          headers: ['Timestamp', 'Actor', 'Action', 'Severity', 'Details'],
          rows: auditLogs.map((a) => [
            (a.timestamp || '').slice(0, 19).replace('T', ' '),
            a.actorEmail || a.actorUid,
            a.action,
            a.severity,
            a.details,
          ]),
        };
    }
  }, [
    selectedReport,
    filteredPayments,
    filteredSessions,
    filteredExpenses,
    workstations,
    branches,
    attendants,
    customers,
    commands,
    auditLogs,
    analytics,
    tenant,
    currency,
  ]);

  const wsRevenueChart = useMemo(
    () =>
      workstations.map((w) => ({
        pc: `PC-${w.computerNumber}`,
        revenue: filteredSessions
          .filter((s) => s.workstationId === w.id)
          .reduce((a, s) => a + s.amountCharged, 0),
        minutes: filteredSessions
          .filter((s) => s.workstationId === w.id)
          .reduce((a, s) => a + s.allocatedMinutes, 0),
      })),
    [workstations, filteredSessions]
  );

  return (
    <div className="space-y-6">
      {/* 8 Core BI Analytics KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Workstation Utilisation', value: `${analytics.utilisationPct}%`, sub: `${analytics.totalBillableHours}h billable / ${analytics.totalAvailableHours}h avail` },
          { label: 'Occupied Computer Hours', value: `${analytics.totalOccupiedHours}h`, sub: `Avg session: ${analytics.avgSessionMinutes} min` },
          { label: 'Avg Revenue / Workstation', value: `${currency} ${analytics.avgRevenuePerWs.toLocaleString()}`, sub: `Peak period: ${analytics.peakPeriod}` },
          { label: 'Net Operating Profit (P&L)', value: `${currency} ${analytics.netProfit.toLocaleString()}`, sub: `Rev ${analytics.totalRevenue.toLocaleString()} · Exp ${analytics.totalExpense.toLocaleString()}` },
        ].map((item) => (
          <div key={item.label} className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs font-medium text-slate-500">{item.label}</p>
            <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1.5">{item.value}</p>
            <p className="text-xs text-slate-500 mt-1">{item.sub}</p>
          </div>
        ))}
      </div>

      {/* 7-Dimension Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-700">Report:</label>
            <select
              value={selectedReport}
              onChange={(e) => setSelectedReport(e.target.value as ReportId)}
              className="text-sm font-medium border border-slate-300 rounded-lg px-3 py-1.5 bg-white text-slate-900"
            >
              {REPORT_TYPES.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => exportRowsToCsv(`gadsa-${selectedReport}`, reportTable.headers, reportTable.rows)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                exportRowsToExcel(`gadsa-${selectedReport}`, reportTable.title, reportTable.headers, reportTable.rows)
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Excel
            </button>
            <button
              type="button"
              onClick={exportPrintableReport}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 pt-2 border-t border-slate-100">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            aria-label="Date From"
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            aria-label="Date To"
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5"
          />
          <select
            value={branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
          >
            <option value="ALL">All Branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
          <select
            value={wsFilter}
            onChange={(e) => setWsFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
          >
            <option value="ALL">All Workstations</option>
            {workstations.map((w) => (
              <option key={w.id} value={w.id}>#{w.computerNumber} {w.name}</option>
            ))}
          </select>
          <select
            value={attendantFilter}
            onChange={(e) => setAttendantFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
          >
            <option value="ALL">All Attendants</option>
            {attendants.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          <select
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
          >
            <option value="ALL">All Payment Methods</option>
            {['CASH', 'MPESA', 'PAYBILL', 'TILL', 'PREPAID', 'COMPLIMENTARY', 'OTHER'].map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-lg px-2 py-1.5 bg-white"
          >
            <option value="ALL">All Session Statuses</option>
            {['ACTIVE', 'PAUSED', 'ENDED', 'EXPIRED', 'SUSPENDED'].map((st) => (
              <option key={st} value={st}>{st}</option>
            ))}
          </select>
        </div>
        {customers.length > 0 && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">Customer filter:</span>
            <select
              value={customerFilter}
              onChange={(e) => setCustomerFilter(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2 py-1 bg-white"
            >
              <option value="ALL">All Customers</option>
              <option value="Walk-in Customer">Walk-in Customer</option>
              {customers.map((c) => (
                <option key={c.id} value={c.fullName}>{c.fullName}</option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Visual Trend Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Revenue per Workstation ({currency})</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={wsRevenueChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="pc" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Bar dataKey="revenue" name={`Revenue (${currency})`} fill="#2563EB" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-3">Billable Minutes Distribution</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={wsRevenueChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="pc" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Area type="monotone" dataKey="minutes" name="Billable Mins" stroke="#0B1426" fill="#2563EB" fillOpacity={0.14} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Live Report Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-purple-700" />
            <h3 className="text-sm font-semibold text-slate-900">{reportTable.title}</h3>
          </div>
          <span className="text-xs font-mono text-slate-500 tabular-nums">
            {reportTable.rows.length} records · Tenant: {tenant.businessName}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
              <tr>
                {reportTable.headers.map((h) => (
                  <th key={h} className="px-4 py-3 font-semibold whitespace-nowrap">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {reportTable.rows.length === 0 ? (
                <tr>
                  <td colSpan={reportTable.headers.length} className="px-4 py-8 text-center text-slate-500 text-sm">
                    No matching database records for the selected filters.
                  </td>
                </tr>
              ) : (
                reportTable.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/70">
                    {row.map((cell, cIdx) => (
                      <td
                        key={cIdx}
                        className={`px-4 py-3 ${
                          typeof cell === 'number' ? 'font-mono tabular-nums font-medium text-slate-900' : 'text-slate-700'
                        }`}
                      >
                        {typeof cell === 'number' ? cell.toLocaleString() : cell}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
