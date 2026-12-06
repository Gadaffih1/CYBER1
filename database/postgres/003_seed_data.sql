-- =============================================================================
-- GADSA CYBER TIMER — Initial Production Seed Data (Migration 003)
-- Seeds default RBAC roles, permissions, and Gadsa Systems subscription plans.
-- =============================================================================

INSERT INTO roles (code, name, scope, description) VALUES
    ('SUPER_ADMIN', 'Gadsa Systems Super Admin', 'PLATFORM', 'Full SaaS platform oversight excluding private customer PII and live screens'),
    ('BUSINESS_OWNER', 'Business Owner', 'TENANT', 'Full ownership of cyber cafe tenant, financials, branches, staff, and workstations'),
    ('BRANCH_MANAGER', 'Branch Manager', 'TENANT', 'Manages assigned branch workstations, attendants, and operational reports'),
    ('ATTENDANT', 'Cyber Cafe Attendant', 'TENANT', 'Fast POS operator for starting, extending, pausing, and ending paid sessions')
ON CONFLICT (code) DO NOTHING;

INSERT INTO permissions (code, module, description) VALUES
    ('platform.tenants.manage', 'PLATFORM', 'Register, approve, suspend, and configure tenants'),
    ('platform.plans.manage', 'PLATFORM', 'Create and edit SaaS subscription plans'),
    ('platform.support.breakglass', 'PLATFORM', 'Purpose-limited audited diagnostic telemetry access'),
    ('tenant.workstations.control', 'WORKSTATIONS', 'Send remote commands to tenant workstations'),
    ('tenant.workstations.bulk', 'WORKSTATIONS', 'Execute bulk workstation commands'),
    ('tenant.sessions.operate', 'SESSIONS', 'Start, extend, pause, resume, and end customer sessions'),
    ('tenant.payments.record', 'BILLING', 'Record session payments and print receipts'),
    ('tenant.accounting.view', 'ACCOUNTING', 'Access P&L, expenses, and cash/M-PESA reconciliation'),
    ('tenant.policies.manage', 'SECURITY', 'Configure application and website restrictions')
ON CONFLICT (code) DO NOTHING;

INSERT INTO subscription_plans (code, name, billing_cycle, price, currency, workstation_limit, branch_limit, user_limit, grace_period_days, reporting_tier, device_control_enabled) VALUES
    ('STARTER_MONTHLY', 'Starter Cyber Monthly', 'MONTHLY', 4500.00, 'KES', 15, 1, 4, 5, 'BASIC', TRUE),
    ('PRO_MONTHLY', 'Pro Multi-Branch Monthly', 'MONTHLY', 11500.00, 'KES', 50, 3, 15, 7, 'ADVANCED', TRUE),
    ('ENTERPRISE_ANNUAL', 'Enterprise Fleet Annual', 'ANNUAL', 180000.00, 'KES', 250, 15, 60, 14, 'ENTERPRISE', TRUE)
ON CONFLICT (code) DO NOTHING;

-- Seed Gadsa Systems SADC Super Admin identity (replace password_hash via Argon2id/scrypt CLI during production provisioning; never commit plaintext passwords)
INSERT INTO users (tenant_id, email, full_name, password_hash, status, email_verified)
SELECT NULL, 'sadc@gadsasystems.co.ke', 'Gadsa SADC Super Admin', 'REPLACE_WITH_ARGON2ID_HASH_ON_DEPLOY', 'ACTIVE', TRUE
WHERE NOT EXISTS (SELECT 1 FROM users WHERE email = 'sadc@gadsasystems.co.ke');

INSERT INTO user_roles (user_id, role_id)
SELECT u.id, r.id
FROM users u
JOIN roles r ON r.code = 'SUPER_ADMIN'
WHERE u.email = 'sadc@gadsasystems.co.ke'
ON CONFLICT DO NOTHING;
