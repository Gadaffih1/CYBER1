-- =============================================================================
-- GADSA CYBER TIMER — PostgreSQL Production Schema (Migration 001)
-- Multi-Tenant SaaS Cyber Cafe Management, Time Billing & Workstation Control
-- Product Owner: GADSA SYSTEMS
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. subscription_plans (Platform-owned)
CREATE TABLE subscription_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    billing_cycle VARCHAR(16) NOT NULL CHECK (billing_cycle IN ('MONTHLY', 'ANNUAL')),
    price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
    currency VARCHAR(8) NOT NULL DEFAULT 'KES',
    workstation_limit INTEGER NOT NULL CHECK (workstation_limit > 0),
    branch_limit INTEGER NOT NULL CHECK (branch_limit > 0),
    user_limit INTEGER NOT NULL CHECK (user_limit > 0),
    grace_period_days INTEGER NOT NULL DEFAULT 7 CHECK (grace_period_days >= 0),
    reporting_tier VARCHAR(24) NOT NULL DEFAULT 'BASIC' CHECK (reporting_tier IN ('BASIC', 'ADVANCED', 'ENTERPRISE')),
    device_control_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. tenants (Independent cyber cafe businesses)
CREATE TABLE tenants (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug VARCHAR(80) NOT NULL UNIQUE,
    business_name VARCHAR(160) NOT NULL,
    owner_name VARCHAR(120) NOT NULL,
    owner_email VARCHAR(200) NOT NULL,
    phone VARCHAR(40),
    country VARCHAR(64) NOT NULL DEFAULT 'Kenya',
    city VARCHAR(80),
    currency VARCHAR(8) NOT NULL DEFAULT 'KES',
    logo_url TEXT,
    welcome_message VARCHAR(300) DEFAULT 'Welcome! Please see the attendant to start your workstation session.',
    status VARCHAR(24) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK (status IN ('PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', 'REJECTED')),
    workstation_limit INTEGER NOT NULL DEFAULT 15,
    branch_limit INTEGER NOT NULL DEFAULT 1,
    user_limit INTEGER NOT NULL DEFAULT 5,
    approved_by UUID,
    approved_at TIMESTAMPTZ,
    rejection_reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. subscriptions
CREATE TABLE subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL REFERENCES subscription_plans(id),
    status VARCHAR(24) NOT NULL CHECK (status IN ('TRIAL', 'ACTIVE', 'GRACE_PERIOD', 'EXPIRED', 'CANCELLED')),
    current_period_start TIMESTAMPTZ NOT NULL,
    current_period_end TIMESTAMPTZ NOT NULL,
    grace_ends_at TIMESTAMPTZ,
    auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_subscriptions_tenant ON subscriptions(tenant_id);

-- 4. branches
CREATE TABLE branches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    code VARCHAR(32) NOT NULL,
    name VARCHAR(120) NOT NULL,
    address VARCHAR(240),
    manager_name VARCHAR(120),
    workstation_capacity INTEGER NOT NULL DEFAULT 20,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INACTIVE', 'MAINTENANCE')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, code)
);
CREATE INDEX idx_branches_tenant ON branches(tenant_id);

-- 5. users
CREATE TABLE users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE, -- NULL only for Gadsa Systems Super Admins
    branch_id UUID REFERENCES branches(id) ON DELETE SET NULL,
    email VARCHAR(200) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(40),
    is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED', 'LOCKED', 'PENDING')),
    mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    recovery_token_hash TEXT,
    recovery_expires_at TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_users_tenant ON users(tenant_id);

-- 6. roles
CREATE TABLE roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE,
    name VARCHAR(80) NOT NULL,
    scope VARCHAR(16) NOT NULL CHECK (scope IN ('PLATFORM', 'TENANT')),
    description TEXT
);

-- 7. permissions
CREATE TABLE permissions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(80) NOT NULL UNIQUE,
    module VARCHAR(40) NOT NULL,
    description TEXT
);

-- 8. user_roles
CREATE TABLE user_roles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    assigned_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (user_id, role_id)
);
CREATE INDEX idx_user_roles_tenant ON user_roles(tenant_id);

-- 9. workstations
CREATE TABLE workstations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    computer_number INTEGER NOT NULL,
    name VARCHAR(80) NOT NULL,
    device_uid VARCHAR(128) NOT NULL UNIQUE,
    mac_address VARCHAR(32),
    os_version VARCHAR(80) NOT NULL DEFAULT 'Windows 11 Pro',
    hourly_rate_override NUMERIC(10, 2),
    status VARCHAR(24) NOT NULL DEFAULT 'LOCKED' CHECK (status IN ('LOCKED', 'UNLOCKED', 'SUSPENDED', 'MAINTENANCE', 'RETIRED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, branch_id, computer_number)
);
CREATE INDEX idx_workstations_tenant ON workstations(tenant_id);

-- 10. workstation_agents
CREATE TABLE workstation_agents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workstation_id UUID NOT NULL UNIQUE REFERENCES workstations(id) ON DELETE CASCADE,
    agent_version VARCHAR(40) NOT NULL,
    dotnet_runtime VARCHAR(40),
    machine_fingerprint VARCHAR(128) NOT NULL,
    last_ip INET,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_workstation_agents_tenant ON workstation_agents(tenant_id);

-- 11. device_credentials
CREATE TABLE device_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workstation_id UUID NOT NULL UNIQUE REFERENCES workstations(id) ON DELETE CASCADE,
    key_id VARCHAR(64) NOT NULL UNIQUE,
    hmac_secret_encrypted TEXT NOT NULL,
    public_key_pem TEXT,
    revoked BOOLEAN NOT NULL DEFAULT FALSE,
    rotated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_device_credentials_tenant ON device_credentials(tenant_id);

-- 12. pricing_packages
CREATE TABLE pricing_packages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE CASCADE,
    workstation_id UUID REFERENCES workstations(id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    billing_type VARCHAR(24) NOT NULL CHECK (billing_type IN ('FIXED_PACKAGE', 'PER_MINUTE', 'PER_HOUR', 'PROMOTIONAL', 'COMPLIMENTARY')),
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    price NUMERIC(12, 2) NOT NULL CHECK (price >= 0),
    grace_minutes INTEGER NOT NULL DEFAULT 2,
    time_band VARCHAR(20) NOT NULL DEFAULT 'ALL_DAY' CHECK (time_band IN ('ALL_DAY', 'PEAK', 'OFF_PEAK', 'NIGHT_OWL')),
    promo_starts_at TIMESTAMPTZ,
    promo_ends_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_pricing_packages_tenant ON pricing_packages(tenant_id);

-- 13. customers (Strictly isolated from Super Admin default visibility)
CREATE TABLE customers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    membership_code VARCHAR(40),
    full_name VARCHAR(120) NOT NULL,
    phone VARCHAR(40),
    email VARCHAR(200),
    prepaid_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (prepaid_balance >= 0),
    outstanding_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00 CHECK (outstanding_balance >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, membership_code)
);
CREATE INDEX idx_customers_tenant ON customers(tenant_id);

-- 14. sessions
CREATE TABLE sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id),
    workstation_id UUID NOT NULL REFERENCES workstations(id),
    customer_id UUID REFERENCES customers(id),
    attendant_id UUID NOT NULL REFERENCES users(id),
    pricing_package_id UUID REFERENCES pricing_packages(id),
    idempotency_key VARCHAR(128) NOT NULL,
    allocated_minutes INTEGER NOT NULL CHECK (allocated_minutes > 0),
    grace_minutes INTEGER NOT NULL DEFAULT 2,
    remaining_seconds INTEGER NOT NULL CHECK (remaining_seconds >= 0),
    amount_charged NUMERIC(12, 2) NOT NULL CHECK (amount_charged >= 0),
    status VARCHAR(24) NOT NULL CHECK (status IN ('PENDING_UNLOCK', 'ACTIVE', 'PAUSED', 'EXPIRED', 'ENDED', 'SUSPENDED')),
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paused_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ NOT NULL,
    ended_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX idx_sessions_tenant_status ON sessions(tenant_id, status);

-- 15. session_events
CREATE TABLE session_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    event_type VARCHAR(40) NOT NULL,
    actor_id UUID REFERENCES users(id),
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_session_events_tenant ON session_events(tenant_id, session_id);

-- 16. session_extensions
CREATE TABLE session_extensions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    attendant_id UUID NOT NULL REFERENCES users(id),
    delta_minutes INTEGER NOT NULL,
    amount_charged NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
    idempotency_key VARCHAR(128) NOT NULL,
    reason VARCHAR(200),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX idx_session_extensions_tenant ON session_extensions(tenant_id);

-- 17. payments
CREATE TABLE payments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id),
    session_id UUID REFERENCES sessions(id),
    subscription_id UUID REFERENCES subscriptions(id),
    customer_id UUID REFERENCES customers(id),
    attendant_id UUID REFERENCES users(id),
    scope VARCHAR(24) NOT NULL CHECK (scope IN ('SESSION', 'SUBSCRIPTION', 'PREPAID_TOPUP', 'REFUND', 'REVERSAL')),
    method VARCHAR(24) NOT NULL CHECK (method IN ('CASH', 'MPESA', 'PAYBILL', 'TILL', 'PREPAID', 'COMPLIMENTARY', 'BANK_TRANSFER', 'OTHER')),
    amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
    currency VARCHAR(8) NOT NULL DEFAULT 'KES',
    external_reference VARCHAR(120),
    idempotency_key VARCHAR(128) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('PENDING', 'COMPLETED', 'FAILED', 'REVERSED', 'REFUNDED')),
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX idx_payments_tenant_date ON payments(tenant_id, recorded_at DESC);

-- 18. transactions (Double-entry style accounting ledger)
CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    payment_id UUID REFERENCES payments(id),
    entry_type VARCHAR(16) NOT NULL CHECK (entry_type IN ('CREDIT', 'DEBIT', 'REVERSAL', 'ADJUSTMENT')),
    account_code VARCHAR(40) NOT NULL,
    amount NUMERIC(12, 2) NOT NULL,
    currency VARCHAR(8) NOT NULL DEFAULT 'KES',
    description VARCHAR(240) NOT NULL,
    created_by UUID REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_transactions_tenant ON transactions(tenant_id);

-- 19. workstation_commands
CREATE TABLE workstation_commands (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    workstation_id UUID NOT NULL REFERENCES workstations(id) ON DELETE CASCADE,
    device_uid VARCHAR(128) NOT NULL,
    command_type VARCHAR(32) NOT NULL CHECK (command_type IN (
        'LOCK', 'UNLOCK', 'START_SESSION', 'ADD_TIME', 'DEDUCT_TIME',
        'PAUSE_TIMER', 'RESUME_TIMER', 'SUSPEND', 'REINSTATE', 'END_SESSION',
        'CLOSE_APPLICATION', 'DISABLE_INTERNET', 'RESTORE_INTERNET',
        'RESTART', 'SHUTDOWN', 'MAINTENANCE_MODE'
    )),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    nonce VARCHAR(128) NOT NULL UNIQUE,
    hmac_signature VARCHAR(128) NOT NULL,
    idempotency_key VARCHAR(128) NOT NULL,
    requested_by UUID NOT NULL REFERENCES users(id),
    status VARCHAR(20) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Delivered', 'Acknowledged', 'Executing', 'Succeeded', 'Failed', 'Expired')),
    retry_count INTEGER NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    acknowledged_at TIMESTAMPTZ,
    completed_at TIMESTAMPTZ,
    error_details TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX idx_commands_tenant_device ON workstation_commands(tenant_id, workstation_id, status);

-- 20. command_acknowledgements
CREATE TABLE command_acknowledgements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    command_id UUID NOT NULL REFERENCES workstation_commands(id) ON DELETE CASCADE,
    device_uid VARCHAR(128) NOT NULL,
    agent_status VARCHAR(20) NOT NULL CHECK (agent_status IN ('Acknowledged', 'Executing', 'Succeeded', 'Failed')),
    agent_timestamp TIMESTAMPTZ NOT NULL,
    signature_verified BOOLEAN NOT NULL DEFAULT TRUE,
    error_details TEXT,
    received_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_cmd_acks_tenant ON command_acknowledgements(tenant_id, command_id);

-- 21. application_policies
CREATE TABLE application_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE CASCADE,
    process_name VARCHAR(120) NOT NULL,
    action VARCHAR(24) NOT NULL CHECK (action IN ('BLOCK', 'ALLOW', 'CLOSE_ON_EXPIRE')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_app_policies_tenant ON application_policies(tenant_id);

-- 22. website_policies
CREATE TABLE website_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE CASCADE,
    domain_pattern VARCHAR(200) NOT NULL,
    action VARCHAR(16) NOT NULL CHECK (action IN ('BLOCK', 'ALLOW')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_web_policies_tenant ON website_policies(tenant_id);

-- 23. device_policies
CREATE TABLE device_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id) ON DELETE CASCADE,
    disable_task_manager BOOLEAN NOT NULL DEFAULT TRUE,
    disable_cmd_powershell BOOLEAN NOT NULL DEFAULT TRUE,
    disable_usb_storage BOOLEAN NOT NULL DEFAULT FALSE,
    offline_lock_on_expiry BOOLEAN NOT NULL DEFAULT TRUE,
    max_offline_drift_seconds INTEGER NOT NULL DEFAULT 120,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_device_policies_tenant ON device_policies(tenant_id);

-- 24. workstation_status
CREATE TABLE workstation_status (
    workstation_id UUID PRIMARY KEY REFERENCES workstations(id) ON DELETE CASCADE,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    is_online BOOLEAN NOT NULL DEFAULT FALSE,
    lock_state VARCHAR(24) NOT NULL DEFAULT 'LOCKED',
    active_session_id UUID REFERENCES sessions(id),
    remaining_seconds INTEGER NOT NULL DEFAULT 0,
    cpu_percent NUMERIC(5, 2),
    memory_percent NUMERIC(5, 2),
    agent_uptime_seconds BIGINT DEFAULT 0,
    last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_ws_status_tenant ON workstation_status(tenant_id, is_online);

-- 25. audit_logs (Append-only)
CREATE TABLE audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    actor_user_id UUID REFERENCES users(id),
    actor_role VARCHAR(40) NOT NULL,
    action VARCHAR(100) NOT NULL,
    resource_type VARCHAR(64) NOT NULL,
    resource_id VARCHAR(128),
    ip_address INET,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_audit_logs_tenant_time ON audit_logs(tenant_id, created_at DESC);

-- 26. security_events
CREATE TABLE security_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    workstation_id UUID REFERENCES workstations(id),
    event_type VARCHAR(64) NOT NULL,
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'HIGH', 'CRITICAL')),
    source_ip INET,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_security_events_tenant ON security_events(tenant_id, severity);

-- 27. expenses
CREATE TABLE expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID REFERENCES branches(id),
    category VARCHAR(32) NOT NULL CHECK (category IN ('INTERNET', 'ELECTRICITY', 'RENT', 'MAINTENANCE', 'SALARIES', 'SOFTWARE', 'OTHER')),
    description VARCHAR(240) NOT NULL,
    amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
    payment_method VARCHAR(32) NOT NULL,
    recorded_by UUID REFERENCES users(id),
    incurred_date DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_expenses_tenant_date ON expenses(tenant_id, incurred_date DESC);

-- 28. notifications
CREATE TABLE notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE,
    recipient_user_id UUID REFERENCES users(id),
    category VARCHAR(24) NOT NULL CHECK (category IN ('BILLING', 'SECURITY', 'AGENT', 'APPROVAL', 'SYSTEM')),
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    title VARCHAR(140) NOT NULL,
    message TEXT NOT NULL,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_notifications_tenant ON notifications(tenant_id, is_read);

-- 29. system_settings
CREATE TABLE system_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID REFERENCES tenants(id) ON DELETE CASCADE, -- NULL for platform-wide Gadsa Systems settings
    setting_key VARCHAR(100) NOT NULL,
    setting_value JSONB NOT NULL,
    updated_by UUID REFERENCES users(id),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (tenant_id, setting_key)
);

-- 30. workstation_install_codes (Tenant-autonomous, time-limited, revocable enrollment codes)
CREATE TABLE workstation_install_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    branch_id UUID NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
    code_hash VARCHAR(128) NOT NULL UNIQUE,
    code_prefix VARCHAR(24) NOT NULL,
    label VARCHAR(120) NOT NULL,
    max_uses INTEGER NOT NULL CHECK (max_uses > 0),
    used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED', 'EXHAUSTED')),
    expires_at TIMESTAMPTZ NOT NULL,
    created_by UUID REFERENCES users(id),
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_install_codes_tenant_status ON workstation_install_codes(tenant_id, status, expires_at);
