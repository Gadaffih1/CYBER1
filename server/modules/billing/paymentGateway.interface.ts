export type PaymentMethod =
  | 'CASH'
  | 'MPESA'
  | 'PAYBILL'
  | 'TILL'
  | 'PREPAID'
  | 'COMPLIMENTARY'
  | 'OTHER';

export type BillingType =
  | 'FIXED_PACKAGE'
  | 'PER_MINUTE'
  | 'PER_HOUR'
  | 'PROMOTIONAL'
  | 'COMPLIMENTARY';

export interface PriceCalculationInput {
  billingType: BillingType;
  durationMinutes: number;
  basePackagePrice: number;
  hourlyRateOverride?: number;
  timeBand?: 'ALL_DAY' | 'PEAK' | 'OFF_PEAK' | 'NIGHT_OWL';
}

export interface PriceCalculationResult {
  subtotal: number;
  discount: number;
  totalCharge: number;
  effectiveRatePerHour: number;
  notes: string;
}

/**
 * Authoritative server-side charge calculation for all timer billing models.
 */
export function calculateSessionCharge(input: PriceCalculationInput): PriceCalculationResult {
  const minutes = Math.max(1, Math.floor(input.durationMinutes));

  if (input.billingType === 'COMPLIMENTARY') {
    return {
      subtotal: 0,
      discount: 0,
      totalCharge: 0,
      effectiveRatePerHour: 0,
      notes: 'Complimentary authorised session',
    };
  }

  if (input.billingType === 'PER_MINUTE') {
    const perMinuteRate = input.hourlyRateOverride
      ? input.hourlyRateOverride / 60
      : input.basePackagePrice;
    const total = Math.round(perMinuteRate * minutes * 100) / 100;
    return {
      subtotal: total,
      discount: 0,
      totalCharge: total,
      effectiveRatePerHour: Math.round(perMinuteRate * 60 * 100) / 100,
      notes: `Per-minute billing (${minutes} min)`,
    };
  }

  if (input.billingType === 'PER_HOUR') {
    const hourlyRate = input.hourlyRateOverride ?? input.basePackagePrice;
    const total = Math.round(((hourlyRate * minutes) / 60) * 100) / 100;
    return {
      subtotal: total,
      discount: 0,
      totalCharge: total,
      effectiveRatePerHour: hourlyRate,
      notes: `Pro-rata hourly billing (${minutes} min @ ${hourlyRate}/hr)`,
    };
  }

  // FIXED_PACKAGE or PROMOTIONAL
  const total = Math.max(0, Math.round(input.basePackagePrice * 100) / 100);
  const effectiveHourly = Math.round(((total * 60) / minutes) * 100) / 100;
  return {
    subtotal: total,
    discount: 0,
    totalCharge: total,
    effectiveRatePerHour: effectiveHourly,
    notes:
      input.billingType === 'PROMOTIONAL'
        ? `Promotional package (${minutes} min)`
        : `Fixed duration package (${minutes} min)`,
  };
}

/**
 * Extensible Payment Gateway interface designed for standalone operation now
 * and pluggable M-PESA Daraja / GADSA POS integration later without hardcoded secrets.
 */
export interface PaymentRequest {
  tenantId: string;
  amount: number;
  currency: string;
  method: PaymentMethod;
  reference?: string;
  idempotencyKey: string;
  customerPhone?: string;
}

export interface PaymentGatewayResult {
  accepted: boolean;
  provider: 'STANDALONE_MANUAL' | 'MPESA_DARAJA' | 'GADSA_POS';
  transactionRef: string;
  status: 'COMPLETED' | 'PENDING' | 'FAILED';
  message: string;
}

export interface IPaymentGateway {
  readonly providerName: PaymentGatewayResult['provider'];
  isConfigured(): boolean;
  processPayment(req: PaymentRequest): Promise<PaymentGatewayResult>;
}

export interface IGadsaPosConnector {
  readonly connected: boolean;
  syncReceipt(receipt: {
    tenantId: string;
    receiptNumber: string;
    amount: number;
    currency: string;
    method: PaymentMethod;
    issuedAt: string;
  }): Promise<{ synced: boolean; posReceiptId?: string }>;
}

export class StandalonePaymentGateway implements IPaymentGateway {
  public readonly providerName = 'STANDALONE_MANUAL' as const;

  public isConfigured(): boolean {
    return true;
  }

  public async processPayment(req: PaymentRequest): Promise<PaymentGatewayResult> {
    if (req.amount < 0) {
      return {
        accepted: false,
        provider: this.providerName,
        transactionRef: '',
        status: 'FAILED',
        message: 'Payment amount cannot be negative.',
      };
    }

    const ref =
      req.reference?.trim() ||
      `GDS-${req.method.slice(0, 3)}-${Date.now().toString(36).toUpperCase()}`;

    return {
      accepted: true,
      provider: this.providerName,
      transactionRef: ref,
      status: 'COMPLETED',
      message: `Recorded ${req.currency} ${req.amount.toFixed(2)} via ${req.method}.`,
    };
  }
}

export class MpesaDarajaGatewayStub implements IPaymentGateway {
  public readonly providerName = 'MPESA_DARAJA' as const;

  public isConfigured(): boolean {
    return (
      process.env.MPESA_DARAJA_ENABLED === 'true' &&
      Boolean(process.env.MPESA_CONSUMER_KEY) &&
      Boolean(process.env.MPESA_CONSUMER_SECRET) &&
      Boolean(process.env.MPESA_PASSKEY)
    );
  }

  public async processPayment(): Promise<PaymentGatewayResult> {
    if (!this.isConfigured()) {
      return {
        accepted: false,
        provider: this.providerName,
        transactionRef: '',
        status: 'FAILED',
        message:
          'M-PESA Daraja API integration is not yet configured in server environment variables. Record M-PESA receipt code via standalone mode.',
      };
    }
    return {
      accepted: false,
      provider: this.providerName,
      transactionRef: '',
      status: 'FAILED',
      message: 'Configure Daraja STK Push callback endpoint before live dispatch.',
    };
  }
}

export const standalonePaymentGateway = new StandalonePaymentGateway();
export const mpesaDarajaGateway = new MpesaDarajaGatewayStub();
