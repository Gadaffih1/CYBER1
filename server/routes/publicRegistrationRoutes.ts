import type { Express } from 'express';
import { z } from 'zod';
import { hashPassword } from '../security/talksasaAuth.ts';
import { talksasaStore } from '../storage/talksasaStore.ts';

/**
 * Public cyber café registration endpoints. Mount with
 * `registerPublicRegistrationRoutes(app)` alongside the authenticated platform routes.
 * Verification delivery is delegated to the configured delivery service; never return OTPs
 * from these routes or write unverified applications to the approval queue.
 */
const challenges = new Map<string, { email: string; phone: string; codeHash: string; expiresAt: number; attempts: number }>();
const registrations = new Map<string, Record<string, unknown>>();

async function sendVerificationCode(email: string, phone: string, code: string): Promise<void> {
  const endpoint = process.env.GADSA_VERIFICATION_WEBHOOK?.trim();
  const secret = process.env.GADSA_VERIFICATION_WEBHOOK_SECRET?.trim();
  if (!endpoint || !secret) throw new Error('Email/SMS verification delivery is not configured. Contact Gadsa Systems support.');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify({ email, phone, code, purpose: 'CYBER_CAFE_REGISTRATION' }),
  });
  if (!response.ok) throw new Error('Unable to deliver the verification code. Please try again later.');
}

export function registerPublicRegistrationRoutes(app: Express): void {
  app.get('/api/v1/public/registration/plans', (_req, res) => {
    const plans = talksasaStore.getPlatformOverview().plans.filter((plan) => plan.active === true);
    res.json({ plans });
  });

  app.post('/api/v1/public/registration/verify/start', async (req, res) => {
    const parsed = z.object({ email: z.string().email().max(200), phone: z.string().min(7).max(40) }).safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Enter a valid email address and phone number.' }); return; }
    const code = String(Math.floor(100000 + Math.random() * 900000));
    const challengeId = crypto.randomUUID();
    try {
      await sendVerificationCode(parsed.data.email.trim().toLowerCase(), parsed.data.phone.trim(), code);
      challenges.set(challengeId, {
        email: parsed.data.email.trim().toLowerCase(), phone: parsed.data.phone.trim(),
        codeHash: hashPassword(code), expiresAt: Date.now() + 10 * 60_000, attempts: 0,
      });
      res.status(201).json({ challengeId });
    } catch (err) {
      res.status(503).json({ error: err instanceof Error ? err.message : 'Verification delivery unavailable.' });
    }
  });

  app.post('/api/v1/public/registration/verify/complete', (req, res) => {
    const schema = z.object({
      challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/),
      ownerName: z.string().trim().min(1).max(120), businessName: z.string().trim().min(1).max(140),
      email: z.string().email().max(200), phone: z.string().trim().min(7).max(40),
      password: z.string().min(10).max(120), location: z.string().trim().min(1).max(120),
      computerCount: z.number().int().min(1).max(2500), businessAddress: z.string().trim().min(1).max(240),
      planId: z.string().min(1).max(128),
    }).safeParse(req.body);
    if (!schema.success) { res.status(400).json({ error: 'Check the registration details and selected plan.' }); return; }

    const input = schema.data;
    const challenge = challenges.get(input.challengeId);
    if (!challenge || challenge.expiresAt <= Date.now() || challenge.attempts >= 5) {
      challenges.delete(input.challengeId);
      res.status(410).json({ error: 'Verification code expired. Request a new code.' }); return;
    }
    if (challenge.email !== input.email.trim().toLowerCase() || challenge.phone !== input.phone.trim()) {
      res.status(400).json({ error: 'The verified email and phone must match the registration details.' }); return;
    }
    challenge.attempts += 1;
    if (!verifyPasswordHash(input.code, challenge.codeHash)) {
      if (challenge.attempts >= 5) challenges.delete(input.challengeId);
      res.status(400).json({ error: 'Incorrect verification code.' }); return;
    }

    const plan = talksasaStore.getPlatformOverview().plans.find((item) => item.id === input.planId && item.active === true);
    if (!plan) { res.status(400).json({ error: 'Choose an available subscription plan.' }); return; }
    if (input.computerCount > Number(plan.workstationLimit)) {
      res.status(400).json({ error: `Selected plan supports ${String(plan.workstationLimit)} computers.` }); return;
    }
    if (talksasaStore.getPlatformOverview().tenants.some((tenant) => String(tenant.ownerEmail).toLowerCase() === input.email.trim().toLowerCase()) ||
        talksasaStore.getPlatformOverview().tenants.some((tenant) => String(tenant.businessName).toLowerCase() === input.businessName.trim().toLowerCase())) {
      res.status(409).json({ error: 'An account already exists for this owner or business.' }); return;
    }
    if (talksasaStore.getPlatformOverview().users?.some((user: { email?: string }) => user.email?.toLowerCase() === input.email.trim().toLowerCase())) {
      res.status(409).json({ error: 'An account already exists for this email address.' }); return;
    }

    const pending = { ...input } as Record<string, unknown>;
    delete pending.password;
    registrations.set(input.challengeId, pending);
    try {
      const tenantId = talksasaStore.registerTenant({
        businessName: input.businessName, ownerName: input.ownerName, ownerEmail: input.email,
        ownerPassword: input.password, phone: input.phone, city: input.location, country: 'Kenya', currency: String(plan.currency || 'KES'),
        planId: plan.id, planName: plan.name, workstationLimit: Number(plan.workstationLimit),
        branchLimit: Number(plan.branchLimit), userLimit: Number(plan.userLimit),
        monthlyFee: plan.billingCycle === 'ANNUAL' ? Math.round(Number(plan.price) / 12) : Number(plan.price),
        gracePeriodDays: Number(plan.gracePeriodDays || 0), status: 'PENDING_APPROVAL',
        subscriptionStatus: 'TRIAL', businessAddress: input.businessAddress, requestedComputerCount: input.computerCount,
        emailVerified: true, phoneVerified: true,
      }, { uid: 'public-registration', email: input.email.trim().toLowerCase() });
      challenges.delete(input.challengeId);
      registrations.delete(input.challengeId);
      res.status(201).json({ submitted: true, tenantId });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : 'Unable to submit registration.' });
    }
  });
}
