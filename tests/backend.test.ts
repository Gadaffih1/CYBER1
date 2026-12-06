import assert from 'node:assert/strict';
import { cryptoService } from '../server/security/cryptoService.ts';
import { CentralWorkstationControlEngine } from '../server/modules/control/commandEngine.ts';
import {
  calculateSessionCharge,
  standalonePaymentGateway,
  mpesaDarajaGateway,
} from '../server/modules/billing/paymentGateway.interface.ts';
import {
  hashPassword,
  issueTalkSasaToken,
  revokeTalkSasaToken,
  verifyPasswordHash,
  verifyTalkSasaToken,
} from '../server/security/talksasaAuth.ts';

async function runTests() {
  console.log('Running GADSA Cyber Timer backend security, control, and billing tests...');

  // 1. HMAC-SHA256 Signing & Tamper Detection
  const signed = cryptoService.signCommand({
    commandId: 'cmd_test_001',
    tenantId: 'tenant-nairobi-hub',
    workstationId: 'ws-01',
    deviceUid: 'WIN11-PC-01',
    commandType: 'START_SESSION',
    payload: { durationMinutes: 60 },
    issuedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
    nonce: 'nonce-abc-123',
  });
  assert.equal(cryptoService.verifyCommandSignature(signed).valid, true, 'Valid HMAC signature must verify');
  assert.equal(
    cryptoService.verifyCommandSignature({ ...signed, tenantId: 'tenant-other' }).valid,
    false,
    'Cross-tenant tampered command must fail HMAC verification'
  );

  // 2. Anti-Replay Nonce Protection
  const firstNonce = cryptoService.consumeNonce('unique-nonce-1', new Date().toISOString());
  const replayNonce = cryptoService.consumeNonce('unique-nonce-1', new Date().toISOString());
  assert.equal(firstNonce.accepted, true, 'First nonce must be accepted');
  assert.equal(replayNonce.accepted, false, 'Replayed nonce must be rejected');

  // 3. Password Hashing (scrypt)
  const hashed = cryptoService.hashPassword('GadsaSecure#2026!');
  assert.equal(cryptoService.verifyPassword('GadsaSecure#2026!', hashed), true);
  assert.equal(cryptoService.verifyPassword('WrongPass', hashed), false);

  // 4. Control Engine: Prevent Unlock on Suspended Workstation & Bulk Unlock Prohibition
  const engine = new CentralWorkstationControlEngine();
  assert.throws(
    () =>
      engine.createAndDispatchCommand({
        tenantId: 'tenant-a',
        workstationId: 'ws-1',
        deviceUid: 'DEV-01',
        commandType: 'UNLOCK',
        requestedByUid: 'uid-1',
        requestedByName: 'Admin',
        workstationSuspended: true,
        hasAuthorizedPaidSession: true,
      }),
    /suspended/i,
    'Must block unlock on suspended workstation'
  );

  assert.throws(
    () =>
      engine.executeBulkCommand({
        tenantId: 'tenant-a',
        commandType: 'UNLOCK',
        targets: [{ workstationId: 'ws-1', deviceUid: 'DEV-01' }],
        requestedByUid: 'uid-1',
        requestedByName: 'Admin',
      }),
    /Bulk UNLOCK/i,
    'Must prohibit bulk unlock'
  );

  // 5. Idempotent Command Deduplication & Acknowledgement Flow
  const cmd1 = engine.createAndDispatchCommand({
    tenantId: 'tenant-a',
    workstationId: 'ws-1',
    deviceUid: 'DEV-01',
    commandType: 'LOCK',
    requestedByUid: 'uid-1',
    requestedByName: 'Admin',
    idempotencyKey: 'idem-lock-001',
  });
  const cmd2 = engine.createAndDispatchCommand({
    tenantId: 'tenant-a',
    workstationId: 'ws-1',
    deviceUid: 'DEV-01',
    commandType: 'LOCK',
    requestedByUid: 'uid-1',
    requestedByName: 'Admin',
    idempotencyKey: 'idem-lock-001',
  });
  assert.equal(cmd1.command.commandId, cmd2.command.commandId, 'Idempotent key must return original command');
  assert.equal(cmd2.deduplicated, true);

  const acked = engine.processAcknowledgement({
    commandId: cmd1.command.commandId,
    tenantId: 'tenant-a',
    deviceUid: 'DEV-01',
    status: 'Succeeded',
    lockState: 'LOCKED',
  });
  assert.equal(acked?.status, 'Succeeded');

  // 6. Billing Engine & M-PESA Daraja Guard
  const hourly = calculateSessionCharge({
    billingType: 'PER_HOUR',
    durationMinutes: 90,
    basePackagePrice: 120,
  });
  assert.equal(hourly.totalCharge, 180, '90 minutes at 120/hr must equal 180');

  const comp = calculateSessionCharge({
    billingType: 'COMPLIMENTARY',
    durationMinutes: 60,
    basePackagePrice: 100,
  });
  assert.equal(comp.totalCharge, 0);

  const manualPay = await standalonePaymentGateway.processPayment({
    tenantId: 'tenant-a',
    amount: 180,
    currency: 'KES',
    method: 'CASH',
    idempotencyKey: 'pay-001',
  });
  assert.equal(manualPay.accepted, true);

  const darajaUnconfigured = await mpesaDarajaGateway.processPayment();
  assert.equal(darajaUnconfigured.accepted, false, 'Unconfigured Daraja must not initiate payments');

  // 7. TalkSasa Server Authentication (scrypt hashing, signed Bearer tokens, tamper & revocation)
  const scryptHash = hashPassword('UnitTestOnly#991');
  assert.equal(verifyPasswordHash('UnitTestOnly#991', scryptHash), true);
  assert.equal(verifyPasswordHash('WrongPass#000', scryptHash), false);

  const issued = issueTalkSasaToken({
    uid: 'superadmin_sadc',
    email: 'sadc@gadsasystems.co.ke',
    displayName: 'Gadsa SADC Super Admin',
    role: 'SUPER_ADMIN',
    tenantId: 'gadsa-platform',
  });
  const verified = verifyTalkSasaToken(issued.token);
  assert.equal(verified?.email, 'sadc@gadsasystems.co.ke');
  assert.equal(verified?.role, 'SUPER_ADMIN');
  assert.equal(verifyTalkSasaToken(`${issued.token}tampered`), null, 'Tampered token must fail');
  revokeTalkSasaToken(issued.token);
  assert.equal(verifyTalkSasaToken(issued.token), null, 'Revoked token must be rejected');

  console.log('ALL BACKEND TESTS PASSED (7/7 suites verified).');
}

runTests().catch((err) => {
  console.error('Backend test failure:', err);
  process.exit(1);
});
