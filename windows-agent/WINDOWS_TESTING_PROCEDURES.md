# GADSA Cyber Timer — Windows 10 & Windows 11 Verification Test Procedures

> **Important Note**: Because this platform enforces actual OS-level Windows workstation controls, the following 10 verification procedures MUST be executed on physical or VM Windows 10 (22H2+) and Windows 11 (23H2+) machines after building `GADSA.CyberTimer.sln` with Visual Studio 2022 / .NET 8 SDK.

| # | Test Scenario | Procedure | Expected Pass Criteria |
|---|---|---|---|
| 1 | **Automatic Startup on Boot** | Reboot workstation without attendant login. Sign into managed `GadsaCustomer` account. | `GadsaCyberTimerAgent` service status is `Running` (`Automatic`); `GADSA.CyberTimer.CustomerShell` launches full-screen in `LOCKED` state. |
| 2 | **Unauthorised Lock Persistence** | Press `Alt+F4`, `Ctrl+Shift+Esc`, `Win+R` on locked screen. | Lock screen remains active; Task Manager disabled by HKCU policy; customer cannot reach Windows desktop without server-signed session. |
| 3 | **Paid Session Unlock** | Attendant records payment & starts 15-min session in Attendant Portal. | Agent verifies HMAC-SHA256 signature & nonce, sends `Acknowledged` -> `Succeeded`, hides lock screen, unlocks Windows desktop. |
| 4 | **Real-Time Expiry Lock** | Allow countdown to reach `00:00`. | `SessionEnforcer` fires `OnSessionExpired`, closes disallowed customer apps, restores branded `CustomerShell` lock screen, clears SQLite active session. |
| 5 | **Safe Recovery After Restart** | Start 30-min session; hard-reboot PC at 20 min remaining. | Upon boot, `LocalStateStore` loads persisted session; if time remains, session resumes accurately; if expired while powered off, workstation stays `LOCKED`. |
| 6 | **Network Failure (Offline Mode)** | Unplug Ethernet/disable Wi-Fi during active 20-min session. | Active session continues counting down monotonically; auto-locks at `00:00`; offline extension/new session attempts are strictly refused; events queue in `pending_events`. |
| 7 | **Reconnection & Event Sync** | Restore internet connectivity after offline expiry. | `CloudTransportClient` reconnects with exponential backoff, flushes `pending_events` to server, syncs lock status with central console. |
| 8 | **Service Recovery** | Terminate `GADSA.CyberTimer.AgentService.exe` via elevated admin prompt. | Windows Service Control Manager restarts service within 5 seconds (`sc.exe failure` recovery policy); active timer resumes from SQLite. |
| 9 | **Agent & Clock Tampering** | Attempt as `GadsaCustomer` to read `C:\ProgramData\GADSA\CyberTimer\agent_state.db` or roll Windows clock backward. | NTFS ACL returns `Access Denied`; monotonic `Stopwatch` ignores wall-clock rollback. |
| 10 | **Tenant Identity Verification** | Send a signed command crafted with another tenant's `TenantId` or replayed `Nonce`. | `CommandAuthenticator.ValidateCommand` rejects with `Tenant identity mismatch` / `Replay detected`, reports `Failed` ACK, logs security event. |

## Windows Edition Policy Matrix
- **Windows 10/11 Home**: Supports Windows Service, CustomerShell, Firewall rules, HKCU Task Manager/Settings policies, USBSTOR registry enforcement. Does **not** support AppLocker or Assigned Access multi-app kiosk.
- **Windows 10/11 Pro**: Adds Group Policy (`gpedit`), Assigned Access, BitLocker, and Software Restriction Policies.
- **Windows 10/11 Enterprise / Education**: Full support for AppLocker, Windows Defender Application Control (WDAC), and Multi-App Assigned Access Kiosk.
