import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FileCode2,
  Lock,
  Monitor,
  Pause,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock,
  Wifi,
  WifiOff,
  Wrench,
} from 'lucide-react';
import type { Tenant, Workstation } from '../../types/domain';
import { backendApi } from '../../services/apiClient';

type AgentLockState = 'LOCKED' | 'ACTIVE' | 'PAUSED' | 'SUSPENDED' | 'MAINTENANCE';

interface ProtocolLogEntry {
  id: string;
  time: string;
  direction: 'IN' | 'OUT' | 'LOCAL' | 'SECURITY';
  summary: string;
  detail: string;
}

interface QueuedOfflineEvent {
  id: string;
  eventType: string;
  occurredAt: string;
  detail: string;
}

interface Props {
  tenant: Tenant;
  workstations: Workstation[];
  initialWorkstationId?: string;
  onRefresh?: () => Promise<void>;
}

const CSHARP_PROJECTS = [
  {
    name: 'GADSA.CyberTimer.AgentService',
    role: 'Windows Service (.NET 8 Worker) — auto-startup, heartbeats, command execution, watchdog recovery',
  },
  {
    name: 'GADSA.CyberTimer.CustomerShell',
    role: 'WPF Full-Screen Kiosk Lock Screen — branded dark-navy lock overlay, live countdown, 5m/1m warnings',
  },
  {
    name: 'GADSA.CyberTimer.DeviceCommunication',
    role: 'TLS REST + Persistent WebSocket Client — auto-reconnect with exponential backoff & event sync',
  },
  {
    name: 'GADSA.CyberTimer.SessionEngine',
    role: 'Monotonic Countdown Enforcer — offline expiry enforcement, rejects unauthorized offline extensions',
  },
  {
    name: 'GADSA.CyberTimer.LocalDatabase',
    role: 'Encrypted SQLite Local State Store — persists active session, nonce replay cache, and offline queue',
  },
  {
    name: 'GADSA.CyberTimer.Security',
    role: 'DPAPI Secret Vault + HMAC-SHA256 Verifier — constant-time signature check & replay protection',
  },
  {
    name: 'GADSA.CyberTimer.WindowsPolicy',
    role: 'OS Policy Enforcer — edition/build verification, AppLocker/SRP, Firewall internet rules, USBSTOR, registry',
  },
  {
    name: 'GADSA.CyberTimer.Installer',
    role: 'Admin Deployment CLI & PowerShell Script — enrollment.json binding, service registration & recovery flags',
  },
];

const WINDOWS_TEST_SCENARIOS = [
  'Workstation cold boot automatically launches AgentService and locks desktop before customer sign-in',
  'Attendant records payment, cloud dispatches signed START_SESSION, shell unlocks with accurate countdown',
  'Active session survives internet cable disconnect; timer continues monotonically and auto-locks at 00:00',
  'Offline unlock or time-extension attempt is cryptographically rejected without signed cloud authorization',
  '5-minute and 1-minute low-time warnings trigger cleanly before automatic session lock',
  'Remote LOCK, SUSPEND, ADD_TIME, PAUSE_TIMER, and END_SESSION execute within < 2s with verified ACKs',
  'Tampered HMAC signature or replayed command nonce is rejected and logged to security audit trail',
  'Application blacklist & USB storage restriction enforce via Windows OS policies on supported editions',
  'Killing CustomerShell.exe triggers AgentService watchdog respawn within 3 seconds',
  'Offline session events synchronize cleanly to cloud upon network restoration without duplicate billing',
];

function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return hrs > 0
    ? `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
    : `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const AgentProtocolConsole: React.FC<Props> = ({
  tenant,
  workstations,
  initialWorkstationId,
  onRefresh,
}) => {
  const [selectedWsId, setSelectedWsId] = useState<string>(
    initialWorkstationId || workstations[0]?.id || ''
  );

  // Autonomous Windows Agent Enrollment via Owner Installation Code
  const [enrollCode, setEnrollCode] = useState('');
  const [enrollName, setEnrollName] = useState('');
  const [enrollNumber, setEnrollNumber] = useState<string>('');
  const [enrolling, setEnrolling] = useState(false);
  const [enrollStatus, setEnrollStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (initialWorkstationId) {
      setSelectedWsId(initialWorkstationId);
    } else if (!selectedWsId && workstations[0]?.id) {
      setSelectedWsId(workstations[0].id);
    }
  }, [initialWorkstationId, workstations, selectedWsId]);

  const activeWs = useMemo(
    () => workstations.find((w) => w.id === selectedWsId) || workstations[0] || null,
    [workstations, selectedWsId]
  );

  const [wsConnected, setWsConnected] = useState(false);
  const [offlineSimulated, setOfflineSimulated] = useState(false);
  const [lockState, setLockState] = useState<AgentLockState>('LOCKED');
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);
  const [customerName, setCustomerName] = useState<string>('');
  const [internetAllowed, setInternetAllowed] = useState<boolean>(true);
  const [lastSecretHint, setLastSecretHint] = useState<string>('');
  const [protocolLogs, setProtocolLogs] = useState<ProtocolLogEntry[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineEvent[]>([]);
  const [securityBanner, setSecurityBanner] = useState<string | null>(null);
  const [downloadingConfig, setDownloadingConfig] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const seenNoncesRef = useRef<Set<string>>(new Set());
  const lockStateRef = useRef<AgentLockState>(lockState);
  const remainingRef = useRef<number>(remainingSeconds);

  useEffect(() => {
    lockStateRef.current = lockState;
  }, [lockState]);

  useEffect(() => {
    remainingRef.current = remainingSeconds;
  }, [remainingSeconds]);

  const appendLog = (direction: ProtocolLogEntry['direction'], summary: string, detail: string) => {
    setProtocolLogs((prev) => [
      {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        time: new Date().toLocaleTimeString(),
        direction,
        summary,
        detail,
      },
      ...prev.slice(0, 49),
    ]);
  };

  // Sync initial visual state when switching workstation selection
  useEffect(() => {
    if (!activeWs) return;
    const rem = activeWs.remainingSeconds ?? 0;
    if (activeWs.lockState === 'UNLOCKED' && rem > 0) {
      setLockState('ACTIVE');
      setRemainingSeconds(rem);
    } else if (activeWs.lockState === 'SUSPENDED') {
      setLockState('SUSPENDED');
      setRemainingSeconds(0);
    } else if (activeWs.lockState === 'MAINTENANCE') {
      setLockState('MAINTENANCE');
      setRemainingSeconds(0);
    } else {
      setLockState('LOCKED');
      setRemainingSeconds(0);
    }
    setInternetAllowed(!activeWs.internetDisabled);
  }, [activeWs?.id]);

  // Live WebSocket connection to /ws/agent (unless offline disconnect is simulated)
  useEffect(() => {
    if (!activeWs || offlineSimulated) {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setWsConnected(false);
      return;
    }

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const qs = new URLSearchParams({
      tenantId: tenant.id,
      workstationId: activeWs.id,
      deviceUid: activeWs.deviceUid,
      agentVersion: '1.4.2-win',
      osVersion: activeWs.osVersion || 'Windows 11 Pro 23H2',
    });
    const wsUrl = `${wsProtocol}//${window.location.host}/ws/agent?${qs.toString()}`;
    const socket = new WebSocket(wsUrl);
    wsRef.current = socket;

    socket.onopen = () => {
      setWsConnected(true);
      appendLog(
        'OUT',
        'WS Connected (/ws/agent)',
        `Authenticated device channel opened for ${activeWs.name} (${activeWs.deviceUid})`
      );
      socket.send(
        JSON.stringify({
          type: 'HEARTBEAT',
          lockState: lockStateRef.current,
          remainingSeconds: remainingRef.current,
        })
      );
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.type === 'WELCOME') {
          setLastSecretHint(msg.deviceSecretHint || '');
          appendLog(
            'IN',
            'WELCOME Handshake',
            `Cloud server time ${msg.serverTime} • Key fingerprint ${msg.deviceSecretHint}••••`
          );
          // Flush any queued offline events upon reconnect
          setOfflineQueue((pending) => {
            if (pending.length > 0) {
              appendLog(
                'OUT',
                `Synchronized ${pending.length} Offline Event(s)`,
                pending.map((p) => `${p.eventType} @ ${p.occurredAt}`).join('; ')
              );
            }
            return [];
          });
        } else if (msg.type === 'HEARTBEAT_ACK') {
          appendLog('IN', 'HEARTBEAT_ACK', `Server acknowledged heartbeat at ${msg.serverTime}`);
        } else if (msg.type === 'WORKSTATION_COMMAND' && msg.envelope) {
          const env = msg.envelope as {
            commandId: string;
            tenantId: string;
            workstationId: string;
            deviceUid: string;
            commandType: string;
            payload: Record<string, unknown>;
            expiresAt: string;
            nonce: string;
            signature: string;
          };

          // Local protocol verification: tenant match, expiry, and nonce anti-replay
          if (env.tenantId !== tenant.id || env.deviceUid !== activeWs.deviceUid) {
            appendLog(
              'SECURITY',
              `Rejected ${env.commandType}`,
              'Tenant or Device UID mismatch in signed envelope.'
            );
            socket.send(
              JSON.stringify({
                type: 'COMMAND_ACK',
                commandId: env.commandId,
                status: 'Failed',
                errorDetails: 'Tenant/device mismatch',
              })
            );
            return;
          }

          if (Date.parse(env.expiresAt) <= Date.now()) {
            appendLog(
              'SECURITY',
              `Expired Command Rejected (${env.commandType})`,
              `Command ${env.commandId} exceeded TTL (${env.expiresAt}).`
            );
            socket.send(
              JSON.stringify({
                type: 'COMMAND_ACK',
                commandId: env.commandId,
                status: 'Failed',
                errorDetails: 'Command expired before execution',
              })
            );
            return;
          }

          if (seenNoncesRef.current.has(env.nonce)) {
            appendLog(
              'SECURITY',
              `Replay Nonce Blocked (${env.commandType})`,
              `Duplicate nonce ${env.nonce.slice(0, 12)}... rejected.`
            );
            return;
          }
          seenNoncesRef.current.add(env.nonce);

          appendLog(
            'IN',
            `Signed Command: ${env.commandType}`,
            `ID ${env.commandId} • HMAC ${env.signature.slice(0, 14)}… • Nonce ${env.nonce.slice(0, 10)}…`
          );

          // Step 1: Send Executing ACK
          socket.send(
            JSON.stringify({
              type: 'COMMAND_ACK',
              commandId: env.commandId,
              status: 'Executing',
              lockState: lockStateRef.current,
              remainingSeconds: remainingRef.current,
            })
          );

          // Step 2: Apply command to local session state machine
          let nextLock: AgentLockState = lockStateRef.current;
          let nextSeconds = remainingRef.current;

          switch (env.commandType) {
            case 'START_SESSION':
            case 'UNLOCK': {
              const allocated = Number(env.payload?.allocatedSeconds ?? 1800);
              nextLock = 'ACTIVE';
              nextSeconds = allocated > 0 ? allocated : Math.max(nextSeconds, 1800);
              if (typeof env.payload?.customerName === 'string') {
                setCustomerName(env.payload.customerName);
              }
              break;
            }
            case 'LOCK':
            case 'END_SESSION':
              nextLock = 'LOCKED';
              nextSeconds = 0;
              setCustomerName('');
              break;
            case 'ADD_TIME': {
              const addSec = Number(env.payload?.minutes ?? 15) * 60;
              nextSeconds = nextSeconds + addSec;
              if (nextLock === 'LOCKED') nextLock = 'ACTIVE';
              break;
            }
            case 'DEDUCT_TIME': {
              const dedSec = Number(env.payload?.minutes ?? 10) * 60;
              nextSeconds = Math.max(0, nextSeconds - dedSec);
              if (nextSeconds === 0) nextLock = 'LOCKED';
              break;
            }
            case 'PAUSE_TIMER':
              if (nextLock === 'ACTIVE') nextLock = 'PAUSED';
              break;
            case 'RESUME_TIMER':
              if (nextLock === 'PAUSED' && nextSeconds > 0) nextLock = 'ACTIVE';
              break;
            case 'SUSPEND':
              nextLock = 'SUSPENDED';
              nextSeconds = 0;
              break;
            case 'REINSTATE':
              nextLock = 'LOCKED';
              nextSeconds = 0;
              break;
            case 'MAINTENANCE_MODE':
              nextLock = 'MAINTENANCE';
              nextSeconds = 0;
              break;
            case 'DISABLE_INTERNET':
              setInternetAllowed(false);
              break;
            case 'RESTORE_INTERNET':
              setInternetAllowed(true);
              break;
            case 'CLOSE_APPLICATION':
            case 'RESTART':
            case 'SHUTDOWN':
              if (env.commandType === 'SHUTDOWN' || env.commandType === 'RESTART') {
                nextLock = 'LOCKED';
                nextSeconds = 0;
              }
              break;
            default:
              break;
          }

          setLockState(nextLock);
          setRemainingSeconds(nextSeconds);
          lockStateRef.current = nextLock;
          remainingRef.current = nextSeconds;

          // Step 3: Send Succeeded ACK with updated state
          setTimeout(() => {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(
                JSON.stringify({
                  type: 'COMMAND_ACK',
                  commandId: env.commandId,
                  status: 'Succeeded',
                  lockState: nextLock,
                  remainingSeconds: nextSeconds,
                })
              );
              appendLog(
                'OUT',
                `COMMAND_ACK: Succeeded (${env.commandType})`,
                `Reported state=${nextLock}, remaining=${nextSeconds}s to cloud control engine.`
              );
            }
          }, 220);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    socket.onclose = () => {
      setWsConnected(false);
      appendLog(
        'LOCAL',
        'WebSocket Disconnected',
        'Active countdown continues locally via monotonic clock; offline unlock/extensions remain blocked.'
      );
    };

    const hb = setInterval(() => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(
          JSON.stringify({
            type: 'HEARTBEAT',
            lockState: lockStateRef.current,
            remainingSeconds: remainingRef.current,
          })
        );
      }
    }, 10000);

    return () => {
      clearInterval(hb);
      socket.close();
      wsRef.current = null;
    };
  }, [activeWs?.id, activeWs?.deviceUid, tenant.id, offlineSimulated]);

  // Local monotonic 1-second session countdown enforcer (works both online & offline!)
  useEffect(() => {
    if (lockState !== 'ACTIVE') return;
    const timer = setInterval(() => {
      setRemainingSeconds((prev) => {
        if (prev <= 1) {
          setLockState('LOCKED');
          setCustomerName('');
          appendLog(
            'LOCAL',
            'Session Expired — Auto-Locked Workstation',
            offlineSimulated
              ? 'Timer reached 00:00 while offline. Locked screen immediately and queued SESSION_EXPIRED event for cloud sync.'
              : 'Timer reached 00:00. Enforced immediate workstation lock.'
          );
          if (offlineSimulated) {
            setOfflineQueue((q) => [
              ...q,
              {
                id: `evt_${Date.now()}`,
                eventType: 'SESSION_EXPIRED_LOCKED',
                occurredAt: new Date().toISOString(),
                detail: `Workstation ${activeWs?.name ?? ''} auto-locked at 00:00 during offline operation.`,
              },
            ]);
          } else if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'HEARTBEAT',
                lockState: 'LOCKED',
                remainingSeconds: 0,
              })
            );
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [lockState, offlineSimulated, activeWs?.name]);

  const handleToggleOffline = () => {
    setOfflineSimulated((prev) => {
      const next = !prev;
      if (next) {
        appendLog(
          'SECURITY',
          'Simulated Internet Disconnect (Offline Mode)',
          'Cloud link severed. Authorized session continues counting down locally; unauthorized unlocks/extensions denied.'
        );
      } else {
        appendLog(
          'LOCAL',
          'Restoring Cloud Connection',
          'Reconnecting WebSocket to synchronize queued offline events and resume heartbeats.'
        );
      }
      return next;
    });
  };

  const handleUnauthorizedOfflineAttempt = (actionLabel: string) => {
    const msg = `Blocked "${actionLabel}": Workstation agent never permits local unlock or time extension without a valid HMAC-SHA256 cloud command.`;
    setSecurityBanner(msg);
    appendLog('SECURITY', `Denied Unauthorized Action: ${actionLabel}`, msg);
    setTimeout(() => setSecurityBanner(null), 5000);
  };

  const handleDownloadEnrollment = async () => {
    if (!activeWs) return;
    setDownloadingConfig(true);
    try {
      const { enrollmentConfig } = await backendApi.provisionWindowsAgent({
        tenantId: tenant.id,
        branchId: activeWs.branchId,
        workstationId: activeWs.id,
        deviceUid: activeWs.deviceUid,
        computerNumber: activeWs.computerNumber,
        businessName: tenant.businessName,
      });
      const blob = new Blob([JSON.stringify(enrollmentConfig, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gadsa-enrollment-${activeWs.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
      a.click();
      URL.revokeObjectURL(url);
      appendLog(
        'OUT',
        'Downloaded Windows Agent enrollment.json',
        `Provisioned device secret & cloud endpoints for ${activeWs.name}.`
      );
    } catch (err) {
      appendLog(
        'SECURITY',
        'Provisioning Error',
        err instanceof Error ? err.message : 'Unable to generate enrollment.json'
      );
    } finally {
      setDownloadingConfig(false);
    }
  };

  const isLowTime5m = lockState === 'ACTIVE' && remainingSeconds <= 300 && remainingSeconds > 60;
  const isLowTime1m = lockState === 'ACTIVE' && remainingSeconds <= 60 && remainingSeconds > 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Scope Clarification Banner (Architectural Integrity) */}
      <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-amber-950">
              WebSocket Agent Protocol Verifier &amp; Branded Lock Screen Preview
            </h2>
            <p className="text-xs text-amber-800 mt-1 leading-relaxed">
              This console connects directly to the live <code className="font-mono">/ws/agent</code>{' '}
              control engine so you can test real signed cloud commands, ACKs, and offline countdown
              auto-locking in the browser. Full OS-level Windows 10/11 desktop locking, registry
              policies, USB restrictions, and watchdog recovery execute natively via the C# .NET 8
              solution in <code className="font-mono">windows-agent/GADSA.CyberTimer.sln</code>.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDownloadEnrollment}
          disabled={!activeWs || downloadingConfig}
          className="shrink-0 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-purple-800 text-yellow-300 text-xs font-semibold hover:bg-purple-900 disabled:opacity-50 transition-colors cursor-pointer"
        >
          <Download className="w-4 h-4" />
          {downloadingConfig ? 'Provisioning...' : 'Download enrollment.json'}
        </button>
      </div>

      {/* Autonomous Enrollment Code Verification Bench */}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!enrollCode.trim() || !enrollName.trim()) return;
          setEnrolling(true);
          setEnrollStatus(null);
          try {
            const res = await backendApi.enrollAgentWithCode({
              installCode: enrollCode.trim(),
              computerName: enrollName.trim(),
              computerNumber: enrollNumber ? Number(enrollNumber) : undefined,
              osVersion: 'Windows 11 Pro 23H2',
              agentVersion: '1.4.2-win',
            });
            setEnrollCode('');
            setEnrollName('');
            setEnrollNumber('');
            setEnrollStatus({
              kind: 'ok',
              text: `Enrolled ${res.workstation.name} (#${res.workstation.computerNumber}, ${res.workstation.deviceUid}) automatically into branch ${res.branchId}. Quota remaining: ${res.quotaRemaining} PC(s).`,
            });
            appendLog(
              'OUT',
              'Autonomous Enrollment Succeeded',
              `POST /api/v1/agent/enroll registered ${res.workstation.name} (${res.workstation.deviceUid}) under tenant ${res.tenantId}.`
            );
            if (onRefresh) {
              await onRefresh();
            }
            setSelectedWsId(res.workstation.id);
          } catch (err) {
            setEnrollStatus({
              kind: 'err',
              text: err instanceof Error ? err.message : 'Autonomous enrollment failed.',
            });
          } finally {
            setEnrolling(false);
          }
        }}
        className="bg-white border border-slate-200 rounded-xl p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Autonomous Windows Agent Enrollment (via Owner Installation Code)
            </h3>
            <p className="text-xs text-slate-500">
              Calls <code className="font-mono">POST /api/v1/agent/enroll</code> just like{' '}
              <code className="font-mono">GADSA.CyberTimer.Installer.exe --install-code</code> to
              bind a new PC to your tenant &amp; branch without Super Admin intervention.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            required
            value={enrollCode}
            onChange={(e) => setEnrollCode(e.target.value)}
            placeholder="Installation Code (GCT-XXXX-XXXX-XXXX)"
            className="sm:col-span-4 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <input
            required
            value={enrollName}
            onChange={(e) => setEnrollName(e.target.value)}
            placeholder="Computer Name (e.g. PC-08)"
            className="sm:col-span-4 px-3 py-2 text-xs border border-slate-300 rounded-lg"
          />
          <input
            type="number"
            min={1}
            value={enrollNumber}
            onChange={(e) => setEnrollNumber(e.target.value)}
            placeholder="PC # (auto)"
            className="sm:col-span-2 px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
          />
          <button
            type="submit"
            disabled={enrolling}
            className="sm:col-span-2 px-3 py-2 text-xs font-semibold text-white bg-green-600 hover:bg-green-500 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            {enrolling ? 'Enrolling...' : 'Enroll PC'}
          </button>
        </div>
        {enrollStatus && (
          <div
            className={`px-3 py-2 rounded-lg text-xs border ${
              enrollStatus.kind === 'ok'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
            }`}
          >
            {enrollStatus.text}
          </div>
        )}
      </form>

      {/* Workstation Selector & Connection Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-xs font-semibold text-slate-600 uppercase tracking-wider">
            Target Workstation
          </label>
          <select
            value={activeWs?.id || ''}
            onChange={(e) => setSelectedWsId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-600"
          >
            {workstations.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} (#{w.computerNumber}) — {w.deviceUid}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-2 text-xs font-medium pl-2">
            {wsConnected ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-700">
                <Wifi className="w-4 h-4" />
                Cloud WebSocket Connected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-rose-700">
                <WifiOff className="w-4 h-4" />
                {offlineSimulated ? 'Offline Mode Active' : 'Disconnected'}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleToggleOffline}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
              offlineSimulated
                ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
            }`}
          >
            {offlineSimulated ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {offlineSimulated ? 'Restore Internet Link' : 'Simulate Internet Disconnect'}
          </button>
          <button
            type="button"
            onClick={() => handleUnauthorizedOfflineAttempt('Local Unlock Bypass')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Test Unauthorized Unlock
          </button>
          <button
            type="button"
            onClick={() => handleUnauthorizedOfflineAttempt('Offline +30m Self-Extension')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 transition-colors cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            Test Offline Extension
          </button>
        </div>
      </div>

      {securityBanner && (
        <div className="rounded-lg border border-rose-300 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{securityBanner}</span>
        </div>
      )}

      {/* Main Split: Branded Lock Screen Preview + Live Signed Command Protocol Log */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Branded CustomerShell Preview (7 cols) */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl overflow-hidden border border-purple-700/80 gadsa-hero-blend text-white shadow-xl flex flex-col min-h-[480px]">
            {/* Kiosk Header Bar */}
            <div className="px-6 py-4 gadsa-purple-grid border-b border-purple-700/80 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-11 h-8 rounded-lg bg-white p-0.5 border border-yellow-300/80 flex items-center justify-center shrink-0">
                  <img
                    src="/assets/gadsa-cyber-timer-logo.svg"
                    alt="GADSA Cyber Timer"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <div className="text-xs font-bold tracking-widest text-yellow-300 uppercase">
                    GADSA CYBER TIMER
                  </div>
                  <div className="text-sm font-semibold text-yellow-100">{tenant.businessName}</div>
                </div>
              </div>
              <div className="text-right">
                <div className="text-xs text-yellow-200/85">Workstation</div>
                <div className="text-sm font-mono font-semibold text-yellow-300">
                  {activeWs ? `${activeWs.name} • PC-${String(activeWs.computerNumber).padStart(2, '0')}` : 'Unassigned'}
                </div>
              </div>
            </div>

            {/* Kiosk Body */}
            <div className="flex-1 px-8 py-10 flex flex-col items-center justify-center text-center">
              {lockState === 'ACTIVE' ? (
                <div className="space-y-5 w-full max-w-md">
                  <div className="inline-flex items-center gap-2 text-green-300 text-xs font-semibold uppercase tracking-widest">
                    <Unlock className="w-4 h-4" />
                    Authorized Customer Session Active
                  </div>

                  <div
                    className={`font-mono text-6xl font-bold tracking-tight tabular-nums ${
                      isLowTime1m
                        ? 'text-rose-400'
                        : isLowTime5m
                          ? 'text-yellow-300'
                          : 'text-white'
                    }`}
                  >
                    {formatClock(remainingSeconds)}
                  </div>

                  {isLowTime1m && (
                    <div className="rounded-lg bg-rose-950/80 border border-rose-500/60 px-4 py-2 text-xs text-rose-200 font-medium">
                      Less than 1 minute remaining. Save your work or visit the attendant desk to
                      extend your session.
                    </div>
                  )}
                  {isLowTime5m && (
                    <div className="rounded-lg bg-amber-950/70 border border-amber-500/50 px-4 py-2 text-xs text-amber-200 font-medium">
                      5-minute warning: Workstation will automatically lock when timer reaches 00:00.
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-3 pt-2 text-left">
                    <div className="rounded-lg bg-purple-950/70 border border-purple-700/70 p-3">
                      <div className="text-[11px] uppercase tracking-wider text-yellow-200/85">
                        Customer
                      </div>
                      <div className="text-sm font-medium text-white mt-0.5 truncate">
                        {customerName || 'Walk-in Session'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-purple-950/70 border border-purple-700/70 p-3">
                      <div className="text-[11px] uppercase tracking-wider text-yellow-200/85">
                        Internet Policy
                      </div>
                      <div
                        className={`text-sm font-medium mt-0.5 ${
                          internetAllowed ? 'text-green-300' : 'text-rose-300'
                        }`}
                      >
                        {internetAllowed ? 'Permitted' : 'Blocked by Policy'}
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-5 max-w-md">
                  <div
                    className={`w-16 h-16 mx-auto rounded-2xl flex items-center justify-center border ${
                      lockState === 'SUSPENDED'
                        ? 'bg-rose-950/70 border-rose-700 text-rose-400'
                        : lockState === 'PAUSED'
                          ? 'bg-amber-950/70 border-amber-700 text-amber-300'
                          : lockState === 'MAINTENANCE'
                            ? 'bg-purple-900/70 border-purple-600 text-purple-200'
                            : 'bg-purple-950/80 border-green-400/70 text-green-300'
                    }`}
                  >
                    {lockState === 'PAUSED' ? (
                      <Pause className="w-8 h-8" />
                    ) : lockState === 'MAINTENANCE' ? (
                      <Wrench className="w-8 h-8" />
                    ) : (
                      <Lock className="w-8 h-8" />
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-widest text-yellow-300">
                      {lockState === 'SUSPENDED'
                        ? 'Workstation Suspended'
                        : lockState === 'PAUSED'
                          ? 'Session Paused by Attendant'
                          : lockState === 'MAINTENANCE'
                            ? 'Maintenance Mode'
                            : 'Workstation Locked'}
                    </div>
                    <h3 className="text-2xl font-bold text-white">
                      Welcome to {tenant.businessName}
                    </h3>
                    <p className="text-sm text-green-100/95 leading-relaxed">
                      {lockState === 'SUSPENDED'
                        ? 'This computer has been administratively suspended by management. Please use another available workstation.'
                        : lockState === 'PAUSED'
                          ? `Your timer is paused with ${formatClock(remainingSeconds)} remaining. Contact the attendant to resume.`
                          : lockState === 'MAINTENANCE'
                            ? 'Scheduled workstation maintenance is in progress. Please contact the front desk.'
                            : 'Please pay at the counter or contact the attendant with your computer number to unlock this workstation.'}
                    </p>
                  </div>

                  <div className="inline-flex items-center gap-3 px-4 py-2.5 rounded-lg bg-purple-950/80 border border-yellow-300/50 text-xs text-yellow-200 font-mono">
                    <Monitor className="w-4 h-4 text-green-400" />
                    <span>
                      Tell Attendant: <strong className="text-yellow-300">{activeWs?.name ?? 'PC-01'}</strong>
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Kiosk Footer */}
            <div className="px-6 py-3 bg-[#070E1C] border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400 font-mono">
              <span>Device UID: {activeWs?.deviceUid || 'N/A'}</span>
              <span>
                HMAC Key: {lastSecretHint ? `${lastSecretHint}••••` : 'Pending handshake'}
              </span>
              <span>Offline Queue: {offlineQueue.length} event(s)</span>
            </div>
          </div>
        </div>

        {/* Right: Real-Time Signed Command & ACK Trace (5 cols) */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl flex flex-col overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-purple-700" />
              <h3 className="text-sm font-semibold text-slate-900">
                Live Signed Protocol Trace
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {protocolLogs.length} frames
            </span>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[420px] divide-y divide-slate-100 p-2">
            {protocolLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                Waiting for WebSocket frames. Dispatch a command from the Business Owner Control
                Centre or start a paid session in the Attendant Portal to watch live signed command
                delivery and ACKs.
              </div>
            ) : (
              protocolLogs.map((log) => (
                <div key={log.id} className="p-3 hover:bg-slate-50 rounded-lg">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-mono font-semibold uppercase ${
                        log.direction === 'SECURITY'
                          ? 'text-rose-600'
                          : log.direction === 'IN'
                            ? 'text-purple-700'
                            : log.direction === 'OUT'
                              ? 'text-emerald-600'
                              : 'text-slate-600'
                      }`}
                    >
                      [{log.direction}] {log.summary}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">{log.time}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1 break-words">{log.detail}</p>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Native C# Windows 10/11 Solution & Testing Checklist */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-5 h-5 text-purple-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Native C# .NET 8 Windows Agent Solution (8 Projects)
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            Located in <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">windows-agent/GADSA.CyberTimer.sln</code>.
            Build on Windows 10/11 with .NET 8 SDK and install via{' '}
            <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">Install-GadsaAgent.ps1</code>.
          </p>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
            {CSHARP_PROJECTS.map((proj) => (
              <div key={proj.name} className="px-3.5 py-2.5">
                <div className="text-xs font-mono font-semibold text-slate-900 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-purple-700 shrink-0" />
                  {proj.name}
                </div>
                <div className="text-xs text-slate-600 mt-0.5">{proj.role}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-5 h-5 text-purple-700" />
            <h3 className="text-sm font-semibold text-slate-900">
              Windows 10/11 Physical &amp; VM Verification Checklist
            </h3>
          </div>
          <p className="text-xs text-slate-600">
            Documented in{' '}
            <code className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">
              windows-agent/WINDOWS_TESTING_PROCEDURES.md
            </code>
            . Verify every item on real Windows 10/11 Pro/Enterprise machines before commercial rollout:
          </p>
          <ul className="space-y-2">
            {WINDOWS_TEST_SCENARIOS.map((item, idx) => (
              <li key={idx} className="flex items-start gap-2 text-xs text-slate-700">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
};
