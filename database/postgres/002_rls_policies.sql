-- =============================================================================
-- GADSA CYBER TIMER — PostgreSQL Row Level Security & Atomic Transactions (002)
-- Enforces strict tenant isolation at the database engine layer.
-- =============================================================================

-- Helper functions reading session-local variables set ONLY by verified backend JWT/middleware:
-- SET LOCAL app.current_tenant_id = '<uuid>';
-- SET LOCAL app.is_super_admin = 'true|false';

CREATE OR REPLACE FUNCTION gadsa_current_tenant() RETURNS UUID AS $$
BEGIN
    RETURN NULLIF(current_setting('app.current_tenant_id', true), '')::UUID;
EXCEPTION WHEN OTHERS THEN
    RETURN NULL;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION gadsa_is_super_admin() RETURNS BOOLEAN AS $$
BEGIN
    RETURN COALESCE(current_setting('app.is_super_admin', true), 'false') = 'true';
END;
$$ LANGUAGE plpgsql STABLE;

-- Enable RLS across ALL tenant-owned tables
DO $$
DECLARE
    tbl TEXT;
    tenant_tables TEXT[] := ARRAY[
        'subscriptions', 'branches', 'users', 'user_roles', 'workstations',
        'workstation_agents', 'device_credentials', 'pricing_packages',
        'sessions', 'session_events', 'session_extensions', 'payments',
        'transactions', 'workstation_commands', 'command_acknowledgements',
        'application_policies', 'website_policies', 'device_policies',
        'workstation_status', 'audit_logs', 'security_events', 'expenses',
        'notifications', 'system_settings', 'workstation_install_codes'
    ];
BEGIN
    FOREACH tbl IN ARRAY tenant_tables LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
        EXECUTE format(
            'CREATE POLICY tenant_isolation_%I ON %I USING (tenant_id = gadsa_current_tenant() OR gadsa_is_super_admin()) WITH CHECK (tenant_id = gadsa_current_tenant() OR gadsa_is_super_admin());',
            tbl, tbl
        );
    END LOOP;
END $$;

-- SPECIAL PRIVACY BOUNDARY ON `customers`:
-- Super Admin does NOT automatically inherit permission to read private customer PII!
ALTER TABLE customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE customers FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_only_customers ON customers
    USING (tenant_id = gadsa_current_tenant())
    WITH CHECK (tenant_id = gadsa_current_tenant());

-- Prevent mutation or deletion of audit_logs (immutable ledger)
CREATE OR REPLACE FUNCTION gadsa_block_audit_mutation() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only and cannot be updated or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION gadsa_block_audit_mutation();

-- =============================================================================
-- ATOMIC TRANSACTIONAL SESSION + PAYMENT CREATION (Financial Integrity)
-- Guarantees payment is recorded BEFORE session & unlock command creation.
-- =============================================================================
CREATE OR REPLACE FUNCTION create_paid_session_atomic(
    p_tenant_id UUID,
    p_branch_id UUID,
    p_workstation_id UUID,
    p_attendant_id UUID,
    p_customer_id UUID,
    p_package_id UUID,
    p_allocated_minutes INTEGER,
    p_grace_minutes INTEGER,
    p_amount NUMERIC,
    p_currency VARCHAR,
    p_payment_method VARCHAR,
    p_payment_ref VARCHAR,
    p_idempotency_key VARCHAR
) RETURNS TABLE(session_id UUID, payment_id UUID, expires_at TIMESTAMPTZ) AS $$
DECLARE
    v_existing_session UUID;
    v_existing_payment UUID;
    v_existing_expiry TIMESTAMPTZ;
    v_session_id UUID;
    v_payment_id UUID;
    v_expires TIMESTAMPTZ;
    v_ws_status VARCHAR;
BEGIN
    -- 1. Enforce tenant context matches verified session variable
    IF gadsa_current_tenant() IS DISTINCT FROM p_tenant_id THEN
        RAISE EXCEPTION 'Tenant context mismatch: unauthorised cross-tenant operation';
    END IF;

    -- 2. Idempotency check (safe retry without double billing)
    SELECT s.id, p.id, s.expires_at
    INTO v_existing_session, v_existing_payment, v_existing_expiry
    FROM sessions s
    JOIN payments p ON p.session_id = s.id
    WHERE s.tenant_id = p_tenant_id AND s.idempotency_key = p_idempotency_key
    LIMIT 1;

    IF v_existing_session IS NOT NULL THEN
        RETURN QUERY SELECT v_existing_session, v_existing_payment, v_existing_expiry;
        RETURN;
    END IF;

    -- 3. Lock workstation row and ensure not suspended/retired
    SELECT status INTO v_ws_status
    FROM workstations
    WHERE id = p_workstation_id AND tenant_id = p_tenant_id
    FOR UPDATE;

    IF v_ws_status IS NULL THEN
        RAISE EXCEPTION 'Workstation not found for tenant';
    END IF;

    IF v_ws_status IN ('SUSPENDED', 'RETIRED', 'MAINTENANCE') THEN
        RAISE EXCEPTION 'Cannot start session: workstation is %', v_ws_status;
    END IF;

    v_expires := NOW() + make_interval(mins => p_allocated_minutes);

    -- 4. Create authorised session in PENDING_UNLOCK (unlocks only after command ACK)
    INSERT INTO sessions (
        tenant_id, branch_id, workstation_id, customer_id, attendant_id,
        pricing_package_id, idempotency_key, allocated_minutes, grace_minutes,
        remaining_seconds, amount_charged, status, started_at, expires_at
    ) VALUES (
        p_tenant_id, p_branch_id, p_workstation_id, p_customer_id, p_attendant_id,
        p_package_id, p_idempotency_key, p_allocated_minutes, p_grace_minutes,
        p_allocated_minutes * 60, p_amount, 'PENDING_UNLOCK', NOW(), v_expires
    ) RETURNING id INTO v_session_id;

    -- 5. Record immutable payment & accounting ledger entry inside the SAME transaction
    INSERT INTO payments (
        tenant_id, branch_id, session_id, customer_id, attendant_id,
        scope, method, amount, currency, external_reference, idempotency_key, status
    ) VALUES (
        p_tenant_id, p_branch_id, v_session_id, p_customer_id, p_attendant_id,
        'SESSION', p_payment_method, p_amount, p_currency, p_payment_ref, p_idempotency_key, 'COMPLETED'
    ) RETURNING id INTO v_payment_id;

    INSERT INTO transactions (
        tenant_id, payment_id, entry_type, account_code, amount, currency, description, created_by
    ) VALUES (
        p_tenant_id, v_payment_id, 'CREDIT', 'REV_SESSION_TIME', p_amount, p_currency,
        'Authorised workstation session payment (' || p_allocated_minutes || ' min)', p_attendant_id
    );

    -- 6. Deduct prepaid balance if PREPAID method used
    IF p_payment_method = 'PREPAID' AND p_customer_id IS NOT NULL THEN
        UPDATE customers
        SET prepaid_balance = prepaid_balance - p_amount, updated_at = NOW()
        WHERE id = p_customer_id AND tenant_id = p_tenant_id AND prepaid_balance >= p_amount;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Insufficient customer prepaid balance';
        END IF;
    END IF;

    RETURN QUERY SELECT v_session_id, v_payment_id, v_expires;
END;
$$ LANGUAGE plpgsql;
