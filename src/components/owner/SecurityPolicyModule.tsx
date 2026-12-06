import React, { useState } from 'react';
import { Lock, RotateCcw, Send, ShieldCheck, Trash2 } from 'lucide-react';
import type { Branch, PolicyRule, Tenant, Workstation } from '../../types/domain';
import {
  createPolicyRule,
  deletePolicyRule,
  rollbackPolicyRule,
} from '../../services/firestoreRepository';
import { backendApi } from '../../services/apiClient';

const POLICY_CATEGORIES: Array<{ value: PolicyRule['policyType']; label: string; windowsMechanism: string }> = [
  { value: 'APP_WHITELIST', label: '1. Application Whitelist', windowsMechanism: 'Windows AppLocker / WDAC (Enterprise/Edu) or SRP (Pro)' },
  { value: 'APP_BLACKLIST', label: '2. Application Blacklist', windowsMechanism: 'AgentService Process Enforcer + HKCU DisallowRun' },
  { value: 'BROWSER', label: '3. Approved Browser Configuration', windowsMechanism: 'Edge/Chrome Enterprise Managed Policy (HKLM\\SOFTWARE\\Policies)' },
  { value: 'WEBSITE', label: '4. Website Blocking', windowsMechanism: 'Windows Defender Firewall + Managed DNS / Hosts Lock' },
  { value: 'USB_STORAGE', label: '5. USB Storage Restrictions', windowsMechanism: 'HKLM\\SYSTEM\\CurrentControlSet\\Services\\USBSTOR Start=4' },
  { value: 'SOFTWARE_INSTALL', label: '6. Software Installation Restrictions', windowsMechanism: 'Standard Non-Admin Account + DisableMSI=2 GPO' },
  { value: 'WINDOWS_SETTINGS', label: '7. Windows Settings Restrictions', windowsMechanism: 'HKCU NoControlPanel=1 & DisableRegistryTools=1' },
  { value: 'DOWNLOADS', label: '8. Download Restrictions', windowsMechanism: 'Managed Browser DownloadRestrictions=3 Policy' },
  { value: 'INTERNET', label: '9. Internet Access Control', windowsMechanism: 'Windows Defender Firewall Outbound Rule (Cloud Endpoint Allowed)' },
  { value: 'PRINTING', label: '10. Printing Permissions', windowsMechanism: 'Windows Print Spooler ACL & Attendant Queue Control' },
  { value: 'CUSTOMER_ACCOUNT', label: '11. Customer Account Restrictions', windowsMechanism: 'Managed Standard Account + DisableTaskMgr=1 + Assigned Access' },
];

interface Props {
  tenant: Tenant;
  branches: Branch[];
  workstations: Workstation[];
  policies: PolicyRule[];
  onRefresh: () => Promise<void>;
  onBanner: (kind: 'ok' | 'err', text: string) => void;
}

export const SecurityPolicyModule: React.FC<Props> = ({
  tenant,
  branches,
  workstations,
  policies,
  onRefresh,
  onBanner,
}) => {
  const [scope, setScope] = useState<'GLOBAL' | 'BRANCH' | 'WORKSTATION'>('GLOBAL');
  const [scopeTargetId, setScopeTargetId] = useState('');
  const [policyType, setPolicyType] = useState<PolicyRule['policyType']>('APP_BLACKLIST');
  const [target, setTarget] = useState('');
  const [action, setAction] = useState<PolicyRule['action']>('BLOCK');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const selectedMeta = POLICY_CATEGORIES.find((c) => c.value === policyType);

  const resolveTargets = (s: 'GLOBAL' | 'BRANCH' | 'WORKSTATION', targetId?: string) => {
    if (s === 'WORKSTATION' && targetId) {
      return workstations.filter((w) => w.id === targetId);
    }
    if (s === 'BRANCH' && targetId) {
      return workstations.filter((w) => w.branchId === targetId);
    }
    return workstations;
  };

  const handleCreateAndDeploy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!target.trim()) return;
    setBusy(true);
    try {
      const scopeName =
        scope === 'GLOBAL'
          ? 'All Branches & Workstations'
          : scope === 'BRANCH'
            ? branches.find((b) => b.id === scopeTargetId)?.name || 'Selected Branch'
            : workstations.find((w) => w.id === scopeTargetId)?.name || 'Selected Workstation';

      const targetWorkstations = resolveTargets(scope, scopeTargetId);
      const policyId = await createPolicyRule(tenant.id, {
        scope,
        scopeTargetId: scope === 'GLOBAL' ? '' : scopeTargetId,
        scopeTargetName: scopeName,
        policyType,
        target: target.trim(),
        action,
        notes: notes.trim() || selectedMeta?.windowsMechanism || '',
        enabled: true,
        acknowledgedCount: targetWorkstations.filter((w) => w.online).length,
      });

      if (targetWorkstations.length > 0) {
        await backendApi.deployPolicy({
          tenantId: tenant.id,
          policyId,
          scope,
          policyType,
          target: target.trim(),
          action,
          targets: targetWorkstations.map((w) => ({
            workstationId: w.id,
            deviceUid: w.deviceUid,
          })),
        });
      }

      setTarget('');
      setNotes('');
      await onRefresh();
      onBanner('ok', `Policy deployed to ${targetWorkstations.length} workstation(s) via signed agent commands.`);
    } catch (err) {
      onBanner('err', err instanceof Error ? err.message : 'Failed to deploy policy.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Privacy & Windows Compatibility Banner */}
      <div className="bg-purple-50 border border-purple-200 rounded-xl p-4 flex items-start gap-3">
        <Lock className="w-5 h-5 text-purple-700 shrink-0 mt-0.5" />
        <div className="text-xs text-purple-950 space-y-1">
          <p className="font-semibold text-sm">OS-Level Windows Enforcement & Customer Privacy Guarantee</p>
          <p>
            Restrictions are enforced natively by <code className="font-mono">GADSA.CyberTimer.WindowsPolicy</code> using supported Windows Group Policy, Defender Firewall, USBSTOR, and AppLocker/SRP mechanisms after verifying Windows 10/11 edition compatibility—never fragile JavaScript browser tricks. Keylogging, password capture, and covert customer surveillance are strictly prohibited.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Policy Creator */}
        <form onSubmit={handleCreateAndDeploy} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 h-fit">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-purple-700" />
            <h3 className="text-base font-semibold text-slate-900">Deploy Security Policy</h3>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Policy Scope</label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(['GLOBAL', 'BRANCH', 'WORKSTATION'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    setScope(s);
                    setScopeTargetId('');
                  }}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                    scope === s ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {s === 'GLOBAL' ? 'Global' : s === 'BRANCH' ? 'Branch' : 'Single PC'}
                </button>
              ))}
            </div>
          </div>

          {scope === 'BRANCH' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Branch</label>
              <select
                required
                value={scopeTargetId}
                onChange={(e) => setScopeTargetId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select branch...</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </select>
            </div>
          )}

          {scope === 'WORKSTATION' && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Workstation</label>
              <select
                required
                value={scopeTargetId}
                onChange={(e) => setScopeTargetId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
              >
                <option value="">Select workstation...</option>
                {workstations.map((w) => (
                  <option key={w.id} value={w.id}>#{w.computerNumber} {w.name}</option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Security Category</label>
            <select
              value={policyType}
              onChange={(e) => setPolicyType(e.target.value as PolicyRule['policyType'])}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              {POLICY_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            {selectedMeta && (
              <p className="text-xs text-slate-500 mt-1">Windows Engine: {selectedMeta.windowsMechanism}</p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Target Process, Domain, or Subsystem</label>
            <input
              required
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              placeholder="e.g. powershell.exe, *.torrent.org, USBSTOR"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Enforcement Action</label>
            <select
              value={action}
              onChange={(e) => setAction(e.target.value as PolicyRule['action'])}
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white"
            >
              <option value="BLOCK">BLOCK</option>
              <option value="ALLOW">ALLOW (Whitelist)</option>
              <option value="RESTRICT">RESTRICT</option>
              <option value="ENFORCE">ENFORCE</option>
              <option value="CLOSE_ON_EXPIRE">CLOSE ON SESSION EXPIRE</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Policy Notes</label>
            <input
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional audit note..."
              className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 text-sm font-medium text-white bg-green-600 hover:bg-green-500 rounded-lg"
          >
            <Send className="w-4 h-4" />
            Save & Deploy to Agents
          </button>
        </form>

        {/* Active Policies, Deployment Status & Rollback */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Active Policies, Deployment Status & Change History</h3>
            <span className="text-xs font-mono text-slate-500 tabular-nums">{policies.length} rules</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs">
                <tr>
                  <th className="px-4 py-3 font-semibold">Category & Scope</th>
                  <th className="px-4 py-3 font-semibold">Target</th>
                  <th className="px-4 py-3 font-semibold">Status & Version</th>
                  <th className="px-4 py-3 font-semibold text-right">Rollback / Delete</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {policies.map((pol) => (
                  <tr key={pol.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3.5">
                      <p className="font-semibold text-slate-900 text-xs">{pol.policyType}</p>
                      <p className="text-xs text-slate-500">
                        {pol.scope || 'GLOBAL'} · {pol.scopeTargetName || 'All Workstations'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="font-mono text-xs text-slate-900">{pol.target}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Action: <span className="font-semibold">{pol.action}</span> · {pol.enabled ? 'Enabled' : 'Disabled'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs">
                      <p className="font-semibold text-slate-800">{pol.deploymentStatus || 'DEPLOYED'}</p>
                      <p className="font-mono text-slate-500 tabular-nums">
                        v{pol.version || 1} · {pol.acknowledgedCount ?? 0} PC ACK
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={async () => {
                          await rollbackPolicyRule(tenant.id, pol);
                          await onRefresh();
                          onBanner('ok', `Rolled back policy "${pol.target}" to v${(pol.version || 1) + 1}.`);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 hover:bg-amber-50 rounded-md"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Rollback
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await deletePolicyRule(tenant.id, pol.id);
                          await onRefresh();
                          onBanner('ok', 'Policy removed.');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs text-red-700 hover:bg-red-50 rounded-md"
                        aria-label="Delete policy"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
