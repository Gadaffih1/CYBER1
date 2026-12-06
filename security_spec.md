# GADSA Cyber Timer — Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Strict Tenant Isolation**: Every business subcollection under `/tenants/{tenantId}/...` MUST verify that the caller is an active member of `tenantId` (or an authorized Super Admin strictly for non-PII operational metadata). Cross-tenant reads or writes are unconditionally denied.
2. **Super Admin Customer Privacy Boundary**: Even Gadsa Systems Super Admins are blocked by Firestore rules from reading `/tenants/{tenantId}/customers/{customerId}` unless they are also the explicit owner/attendant of that tenant. Customer PII, passwords, and live screens are never exposed to platform administrators.
3. **Anti-Self-Escalation**: Users cannot assign themselves `SUPER_ADMIN` or `BUSINESS_OWNER` roles during registration or profile updates.
4. **Immutable Audit Trail**: `/auditLogs/{logId}` documents are append-only (`allow update, delete: if false`).
5. **Financial Immutability**: Once a payment record in `/tenants/{tenantId}/payments/{paymentId}` or `/subscriptionPayments/{paymentId}` reaches a terminal state (`REFUNDED` or `REVERSED`), it cannot be mutated by non-admins, and `amount` / `idempotencyKey` are immutable after creation.
6. **Path & Size Hardening**: Every document ID matches `^[a-zA-Z0-9_\-]+$` (<= 128 chars), every string has an explicit `.size()` bound, and every write validates exact allowed keys via `hasAll` / `hasOnly` and `affectedKeys().hasOnly(...)`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Cross-Tenant Workstation Hijack**: Attendant from `tenant-a` attempts to update `/tenants/tenant-b/workstations/pc-01` -> MUST BE `PERMISSION_DENIED`.
2. **Super Admin Customer PII Snooping**: Platform Super Admin (not a member of `tenant-a`) attempts `get` or `list` on `/tenants/tenant-a/customers/cust-01` -> MUST BE `PERMISSION_DENIED`.
3. **Self-Assigned Super Admin Role**: Standard user attempts to create `/users/{uid}` with `role: "SUPER_ADMIN"` -> MUST BE `PERMISSION_DENIED`.
4. **Shadow Field Injection on Tenant**: User attempts to inject ghost key `isBypassApproved: true` while creating/updating `/tenants/tenant-a` -> MUST BE `PERMISSION_DENIED`.
5. **Email Spoofing Without Verification**: Unverified token (`email_verified: false`) matching admin email attempts to write `/subscriptionPlans/pro` -> MUST BE `PERMISSION_DENIED`.
6. **Audit Log Tampering**: Any user (including Super Admin) attempts `update` or `delete` on `/auditLogs/log-01` -> MUST BE `PERMISSION_DENIED`.
7. **ID Poisoning Attack**: Attacker tries to create `/tenants/../../admin/workstations/a*200` -> MUST BE `PERMISSION_DENIED`.
8. **Value Poisoning on Command Status**: Attendant tries to set `status: 12345` or 1MB payload string on `/tenants/tenant-a/commands/cmd-1` -> MUST BE `PERMISSION_DENIED`.
9. **Attendant Modifying Owner Expenses**: User with `role: "ATTENDANT"` attempts to create/delete `/tenants/tenant-a/expenses/exp-1` -> MUST BE `PERMISSION_DENIED`.
10. **Payment Amount Tampering After Creation**: User attempts to change `amount` on an existing `/tenants/tenant-a/payments/pay-1` -> MUST BE `PERMISSION_DENIED`.
11. **Terminal Session Re-Activation**: Attendant attempts to mutate a session already in `status: "ENDED"` -> MUST BE `PERMISSION_DENIED`.
12. **Blanket Unscoped Query Scraping**: Authenticated non-admin attempts `list` on `/users` or `/subscriptionPayments` without tenant/owner match -> MUST BE `PERMISSION_DENIED`.
