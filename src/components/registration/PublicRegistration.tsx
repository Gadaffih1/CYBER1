import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, ShieldCheck, X } from 'lucide-react';
import type { SubscriptionPlan } from '../../types/domain';
import { publicRegistrationApi } from '../../services/registrationApi';

interface Props {
  onClose: () => void;
}

type RegistrationDraft = {
  ownerName: string;
  businessName: string;
  email: string;
  phone: string;
  password: string;
  location: string;
  computerCount: number;
  businessAddress: string;
  planId: string;
};

const emptyDraft: RegistrationDraft = {
  ownerName: '', businessName: '', email: '', phone: '', password: '', location: '',
  computerCount: 1, businessAddress: '', planId: '',
};

const inputClass = 'w-full rounded-lg border border-purple-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none focus:border-green-500 focus:ring-2 focus:ring-green-500/20';

export function PublicRegistration({ onClose }: Props) {
  const [draft, setDraft] = useState(emptyDraft);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [step, setStep] = useState(1);
  const [challengeId, setChallengeId] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    publicRegistrationApi.getPlans().then((items) => {
      setPlans(items);
      if (items[0]) setDraft((current) => ({ ...current, planId: current.planId || items[0].id }));
    }).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Unable to load plans.'));
  }, []);

  const patch = <K extends keyof RegistrationDraft>(key: K, value: RegistrationDraft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const requestCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      const result = await publicRegistrationApi.requestVerification({
        email: draft.email, phone: draft.phone,
      });
      setChallengeId(result.challengeId);
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send verification code.');
    } finally { setBusy(false); }
  };

  const verifyAndSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await publicRegistrationApi.verifyAndRegister({
        challengeId, code: verificationCode, ...draft,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not complete registration.');
    } finally { setBusy(false); }
  };

  const selectedPlan = plans.find((plan) => plan.id === draft.planId);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-purple-950/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="registration-title">
      <section className="my-6 w-full max-w-2xl overflow-hidden rounded-2xl bg-white text-slate-900 shadow-2xl">
        <header className="gadsa-purple-grid flex items-center justify-between px-6 py-5 text-yellow-200">
          <div className="flex items-center gap-3">
            <span className="rounded-xl bg-green-400 p-2 text-purple-950"><Building2 className="h-5 w-5" /></span>
            <div><h2 id="registration-title" className="text-lg font-bold text-yellow-200">Register Your Cyber Café</h2><p className="text-xs text-purple-100">Business registration · Super Admin review</p></div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-white/10" aria-label="Close registration"><X className="h-5 w-5" /></button>
        </header>

        {submitted ? (
          <div className="space-y-4 p-8 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-green-600" />
            <h3 className="text-xl font-bold text-purple-950">Registration submitted</h3>
            <p className="mx-auto max-w-md text-sm leading-6 text-slate-600">Your verified business details are in the Gadsa Systems Super Admin approval queue. You can sign in after approval and subscription activation. Workstations and attendant accounts will then be managed by you within your plan.</p>
            <button type="button" onClick={onClose} className="rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-500">Back to sign in</button>
          </div>
        ) : (
          <>
            <div className="px-6 pt-5">
              <div className="mb-5 flex items-center gap-2 text-xs font-semibold">
                {['Business details', 'Verify & choose plan'].map((label, index) => <div key={label} className={`flex flex-1 items-center gap-2 ${step >= index + 1 ? 'text-purple-900' : 'text-slate-400'}`}><span className={`grid h-7 w-7 place-items-center rounded-full ${step >= index + 1 ? 'bg-green-400 text-purple-950' : 'bg-slate-100'}`}>{index + 1}</span>{label}</div>)}
              </div>
              {error && <div role="alert" className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-800">{error}</div>}
            </div>

            {step === 1 ? (
              <form onSubmit={requestCode} className="space-y-4 px-6 pb-6">
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="space-y-1.5 text-xs font-semibold">Full name<input required maxLength={120} autoComplete="name" className={inputClass} value={draft.ownerName} onChange={(e) => patch('ownerName', e.target.value)} /></label>
                  <label className="space-y-1.5 text-xs font-semibold">Business name<input required maxLength={140} className={inputClass} value={draft.businessName} onChange={(e) => patch('businessName', e.target.value)} /></label>
                  <label className="space-y-1.5 text-xs font-semibold">Email address<input required type="email" autoComplete="email" className={inputClass} value={draft.email} onChange={(e) => patch('email', e.target.value)} /></label>
                  <label className="space-y-1.5 text-xs font-semibold">Phone number<input required type="tel" autoComplete="tel" maxLength={40} className={inputClass} value={draft.phone} onChange={(e) => patch('phone', e.target.value)} /></label>
                  <label className="space-y-1.5 text-xs font-semibold">Password<input required type="password" minLength={10} maxLength={120} autoComplete="new-password" className={inputClass} value={draft.password} onChange={(e) => patch('password', e.target.value)} /><span className="block font-normal text-slate-500">Use at least 10 characters.</span></label>
                  <label className="space-y-1.5 text-xs font-semibold">Cyber café location<input required maxLength={120} className={inputClass} placeholder="City or town" value={draft.location} onChange={(e) => patch('location', e.target.value)} /></label>
                  <label className="space-y-1.5 text-xs font-semibold">Number of computers<input required type="number" min={1} max={2500} className={inputClass} value={draft.computerCount} onChange={(e) => patch('computerCount', Number(e.target.value))} /></label>
                  <label className="space-y-1.5 text-xs font-semibold sm:col-span-2">Business address<textarea required maxLength={240} rows={2} className={inputClass} value={draft.businessAddress} onChange={(e) => patch('businessAddress', e.target.value)} /></label>
                </div>
                <div className="flex justify-end pt-1"><button disabled={busy} type="submit" className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-500 disabled:opacity-60">{busy ? 'Sending code…' : 'Verify account'}<ArrowRight className="h-4 w-4" /></button></div>
              </form>
            ) : (
              <form onSubmit={verifyAndSubmit} className="space-y-5 px-6 pb-6">
                <div className="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-950"><ShieldCheck className="mr-2 inline h-4 w-4" />Enter the verification code sent to your email or phone. Verification is required before submitting your application.</div>
                <label className="block space-y-1.5 text-xs font-semibold">Verification code<input required inputMode="numeric" autoComplete="one-time-code" maxLength={8} className={`${inputClass} max-w-xs font-mono tracking-[0.3em]`} value={verificationCode} onChange={(e) => setVerificationCode(e.target.value.replace(/\D/g, ''))} /></label>
                <div>
                  <h3 className="mb-2 text-sm font-bold text-purple-950">Choose subscription</h3>
                  {plans.length ? <div className="grid gap-3 sm:grid-cols-2">{plans.map((plan) => <label key={plan.id} className={`cursor-pointer rounded-xl border p-4 transition ${draft.planId === plan.id ? 'border-green-500 bg-green-50 ring-2 ring-green-500/20' : 'border-slate-200 hover:border-purple-300'}`}><input className="sr-only" type="radio" name="plan" value={plan.id} checked={draft.planId === plan.id} onChange={() => patch('planId', plan.id)} /><span className="block font-bold text-purple-950">{plan.name}</span><span className="mt-1 block text-xs text-slate-600">{plan.workstationLimit} computers · {plan.branchLimit} branches · {plan.billingCycle.toLowerCase()}</span><span className="mt-2 block font-mono text-sm font-semibold">{plan.currency} {plan.price.toLocaleString()}</span></label>)}</div> : <p className="text-sm text-slate-500">No subscription plans are currently available.</p>}
                </div>
                {selectedPlan && draft.computerCount > selectedPlan.workstationLimit && <p className="text-sm text-amber-800">This plan allows {selectedPlan.workstationLimit} computers. Choose a plan that supports your {draft.computerCount} computers.</p>}
                <div className="flex flex-wrap justify-between gap-3 border-t border-slate-100 pt-4"><button type="button" onClick={() => setStep(1)} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"><ArrowLeft className="h-4 w-4" />Back</button><button disabled={busy || !plans.length || !selectedPlan || draft.computerCount > (selectedPlan?.workstationLimit ?? 0)} type="submit" className="rounded-lg bg-green-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-500 disabled:opacity-50">{busy ? 'Submitting…' : 'Submit for approval'}</button></div>
              </form>
            )}
          </>
        )}
      </section>
    </div>
  );
}
