# GADSA CYBER TIMER — Complete Engineering & Architecture Blueprint
**Product Owner:** GADSA SYSTEMS  
**Platform Type:** Commercial Multi-Tenant SaaS Cyber Cafe Management, Time Billing & Windows 10/11 Workstation Control Platform

---

## 1. Complete Project Directory Structure
```text
gadsa-cyber-timer/
├── server.ts                                 # Express REST + WebSocket (/ws/agent, /ws/console) + Vite server
├── server/
│   ├── security/
│   │   ├── cryptoService.ts                  # HMAC-SHA256 command signing, anti-replay nonce cache, scrypt
│   │   └── authMiddleware.ts                 # Firebase ID token verification & HMAC device authentication
│   └── modules/
│       ├── control/commandEngine.ts          # Central Workstation Control Engine (16 commands, 7 statuses, bulk guards)
│       └── billing/paymentGateway.interface.ts # Authoritative pricing calculator + GADSA POS & Daraja interfaces
├── database/postgres/
│   ├── 001_initial_schema.sql                # All 29 PostgreSQL tables with tenant_id isolation
│   ├── 002_rls_policies.sql                  # Row Level Security policies + Super Admin customer PII barrier + atomic SQL tx
│   └── 003_seed_data.sql                     # Roles, permissions, and Gadsa Systems subscription plans
├── firebase-blueprint.json                   # Live cloud Firestore data blueprint IR
├── firestore.rules                           # Hardened Eight-Pillar Firestore Security Rules (ESLint verified)
├── security_spec.md                          # Phase 0 Payload-First Security TDD & Dirty Dozen threat model
├── tests/backend.test.ts                     # Automated backend security, command, idempotency, and billing tests
├── windows-agent/
│   ├── GADSA.CyberTimer.sln                  # 8-project Visual Studio .NET 8 Windows solution
│   ├── WINDOWS_TESTING_PROCEDURES.md         # 10 Windows 10/11 physical/VM validation procedures
│   └── src/
│       ├── GADSA.CyberTimer.AgentService/    # .NET 8 Windows Worker Service (auto-start, IPC, command executor)
│       ├── GADSA.CyberTimer.CustomerShell/   # WPF .NET 8 branded full-screen workstation lock shell
│       ├── GADSA.CyberTimer.DeviceCommunication/ # TLS WebSocket + HMAC REST client + offline reconciliation
│       ├── GADSA.CyberTimer.SessionEngine/   # Monotonic Stopwatch countdown & offline lock enforcer
│       ├── GADSA.CyberTimer.LocalDatabase/   # SQLite persistent local state + idempotency + offline queue
│       ├── GADSA.CyberTimer.Security/        # HMAC-SHA256 verification, replay guard, Windows DPAPI
│       ├── GADSA.CyberTimer.WindowsPolicy/   # Windows edition check, Firewall, USBSTOR, HKCU/GPO enforcement
│       └── GADSA.CyberTimer.Installer/       # Pre-flight validator & elevated PowerShell provisioning script
└── src/
    ├── lib/firebase.ts                       # Firebase Auth + Firestore SDK + startup connection check + error handler
    ├── types/domain.ts                       # Shared strict TypeScript domain models
    ├── services/
    │   ├── firestoreRepository.ts            # Real Firestore multi-tenant CRUD + transactional session/payment ops
    │   ├── apiClient.ts                      # Authenticated Bearer token REST + WebSocket client
    │   └── reportExporter.ts                 # Real CSV, Excel (.xls SpreadsheetML), and Print-PDF export engine
    └── components/
        ├── super-admin/                      # 14-module Gadsa Systems Super Admin Portal
        ├── owner/                            # 15-module Business Owner Portal (incl. Control Centre, Security Policies, 18 BI Reports)
        ├── attendant/                        # Fast Attendant POS Portal + Thermal Receipt Printer
        └── agent/                            # Live WebSocket Agent Protocol Verifier & Branded Lock Screen Preview
```

## 2. Technical Architecture
- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 + Recharts, role-isolated across Gadsa Systems Super Admin Portal, Business Owner Portal, Branch Manager View, and Fast Attendant POS Portal.
- **Real-Time Control Plane**: Node.js + Express + `ws` WebSocket gateway serving `/api/v1/*` REST APIs, `/ws/agent` persistent workstation connections, and `/ws/console` operator telemetry streams on port 3000.
- **Database Layer**:
  - **PostgreSQL + RLS Deployment Package** (`database/postgres/`): All 29 tables with `tenant_id`, `FORCE ROW LEVEL SECURITY`, session-local tenant variables, and atomic payment-session stored procedure.
  - **Live Cloud Runtime in AI Studio**: Firebase Firestore with tenant-isolated subcollections (`/tenants/{tenantId}/*`) protected by ESLint-audited Eight-Pillar `firestore.rules`.
- **Windows Endpoint Plane**: Native C# .NET 8 Worker Service (`GadsaCyberTimerAgent`) + WPF `CustomerShell` communicating via local named pipe (`GADSA_CYBERTIMER_SHELL_IPC`), SQLite local state store, and TLS WebSockets.

## 3. Database Schema & 4. API Specification
- Full 29-table PostgreSQL DDL: `database/postgres/001_initial_schema.sql` & `002_rls_policies.sql`.
- Key Live Endpoints: `GET /api/v1/health`, `GET /api/v1/monitoring/summary`, `POST /api/v1/billing/calculate`, `POST /api/v1/sessions/authorize`, `POST /api/v1/commands`, `POST /api/v1/commands/bulk`, `GET /api/v1/commands`, `POST /api/v1/devices/provision`, `POST /api/v1/policies/deploy`, `POST /api/v1/agent/heartbeat`, `POST /api/v1/agent/ack`.

## 5. User Role & Permission Matrix
| Capability | SUPER_ADMIN | BUSINESS_OWNER | BRANCH_MANAGER | ATTENDANT |
|---|---|---|---|---|
| Register/Approve/Suspend Tenants & Plans | Full | Denied | Denied | Denied |
| View Private Customer PII / Passwords / Live Screens | **Blocked by Policy & RLS** | Own Tenant | Own Branch | Own Shift (No passwords) |
| Manage Branches, Pricing, Expenses, Security Policies | Governance Only | Full (Own Tenant) | Branch Scope | Read Only |
| Start/Extend/Pause/End Paid Sessions & Print Receipts | Denied (unless tenant owner) | Full | Full | Full |
| Bulk Workstation Lock/Suspend/Restart/Shutdown | Emergency Governance | Full (No Bulk Unlock) | Branch Scope | Single PC Only |
| Purpose-Limited Audited Diagnostics | Ticket + Justification Logged | Approve/Audit | View | Denied |

## 6. Workstation Agent & 7. Security Architecture
- Every command is signed with per-device HMAC-SHA256 over canonical fields (`commandId|tenantId|deviceUid|commandType|issuedAt|expiresAt|nonce|payload`), verified with constant-time comparison, bounded by a 90s TTL and 5-minute anti-replay nonce cache.
- Bulk `UNLOCK` / `START_SESSION` is strictly blocked at the API and engine layers.
- Payment recording and session authorization occur atomically with idempotency keys before any `START_SESSION` unlock command is generated.
- Zero keylogging, zero password interception, zero covert surveillance.

## 8. Milestones, 9. Testing Strategy & 10. Deployment Architecture
- **Automated Backend Tests**: `npm run test:backend` (`tests/backend.test.ts`).
- **Firestore Security Rule Verification**: ESLint `@firebase/eslint-plugin-security-rules` + `firestore.rules.test.ts` Dirty Dozen suite.
- **Windows Agent Validation**: Execute all 10 scenarios in `windows-agent/WINDOWS_TESTING_PROCEDURES.md` on Windows 10/11 target hardware.
- **Production Cloud Deployment**: Containerized Node/NestJS control plane behind TLS load balancer + Managed PostgreSQL with daily encrypted backups & PITR + signed MSI/PowerShell workstation agent rollout.
