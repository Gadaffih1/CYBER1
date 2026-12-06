# Public Cyber Café Registration

The registration flow exposes endpoints in `server/routes/publicRegistrationRoutes.ts`. To enable it, import and call `registerPublicRegistrationRoutes(app)` from the Express bootstrap before static frontend handling.

Verification delivery is intentionally server-side. Configure `GADSA_VERIFICATION_WEBHOOK` and `GADSA_VERIFICATION_WEBHOOK_SECRET` with an HTTPS email/SMS delivery service; the webhook receives `{ email, phone, code, purpose }`. The verification code is never returned to the browser. Without a configured delivery provider, code requests fail closed and no registration enters the approval queue.

After verification, new owners and tenants are created as `PENDING`; login remains blocked until Super Admin approval activates the owner. Workstation and staff management remains tenant-owner controlled after activation.
