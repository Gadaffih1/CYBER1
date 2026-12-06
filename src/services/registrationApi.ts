import type { SubscriptionPlan } from '../types/domain';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Registration request failed (${response.status}).`);
  return data as T;
}

export const publicRegistrationApi = {
  async getPlans(): Promise<SubscriptionPlan[]> {
    const result = await request<{ plans: SubscriptionPlan[] }>('/api/v1/public/registration/plans');
    return result.plans;
  },
  requestVerification(input: { email: string; phone: string }) {
    return request<{ challengeId: string }>('/api/v1/public/registration/verify/start', input);
  },
  verifyAndRegister(input: {
    challengeId: string;
    code: string;
    ownerName: string;
    businessName: string;
    email: string;
    phone: string;
    password: string;
    location: string;
    computerCount: number;
    businessAddress: string;
    planId: string;
  }) {
    return request<{ submitted: boolean; tenantId: string }>(
      '/api/v1/public/registration/verify/complete', input
    );
  },
};
