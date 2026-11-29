import { z } from 'zod';

export const upiId = z.string().trim().min(3).max(120).regex(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+$/).transform((value) => value.toLowerCase());
export const upiMerchantName = z.string().trim().min(2).max(80).refine((name) => !/[\u0000-\u001f\u007f]/.test(name), 'Enter a printable merchant name');

export function upiPayload(settings: { id: string; merchantName: string }, amount: string, reference: string) {
  const fields = new URLSearchParams({
    pa: settings.id,
    pn: settings.merchantName,
    am: amount,
    cu: 'INR',
    tn: reference,
  });
  return `upi://pay?${fields.toString().replaceAll('+', '%20')}`;
}
