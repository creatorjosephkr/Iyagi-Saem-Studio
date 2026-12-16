import { describe, expect, it } from 'vitest';
import { isGeminiQuotaOrCreditError } from '../src/main/services/geminiService';

describe('isGeminiQuotaOrCreditError', () => {
  it('returns true for HTTP 429 / 402 status or nested error codes', () => {
    expect(isGeminiQuotaOrCreditError({ status: 429, message: 'Too Many Requests' })).toBe(true);
    expect(isGeminiQuotaOrCreditError({ status: 402, message: 'Payment Required' })).toBe(true);
    expect(
      isGeminiQuotaOrCreditError({
        error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded' },
      }),
    ).toBe(true);
    expect(isGeminiQuotaOrCreditError({ response: { status: 429 } })).toBe(true);
  });

  it('returns true for quota, billing, and credit shortage messages', () => {
    expect(
      isGeminiQuotaOrCreditError(
        new Error('You exceeded your current quota, please check your plan and billing details.'),
      ),
    ).toBe(true);
    expect(isGeminiQuotaOrCreditError(new Error('RESOURCE_EXHAUSTED: rate limit reached'))).toBe(
      true,
    );
    expect(isGeminiQuotaOrCreditError(new Error('BILLING_DISABLED for this project'))).toBe(true);
    expect(isGeminiQuotaOrCreditError(new Error('Request failed: insufficient credits'))).toBe(
      true,
    );
    expect(isGeminiQuotaOrCreditError(new Error('Project spending cap exceeded'))).toBe(true);
    expect(isGeminiQuotaOrCreditError(new Error('크레딧 부족으로 요청이 거부되었습니다.'))).toBe(
      true,
    );
    expect(isGeminiQuotaOrCreditError(new Error('일일 할당량 초과'))).toBe(true);
  });

  it('returns false for non-quota errors and nullish values', () => {
    expect(isGeminiQuotaOrCreditError(null)).toBe(false);
    expect(isGeminiQuotaOrCreditError(undefined)).toBe(false);
    expect(
      isGeminiQuotaOrCreditError({ status: 401, message: 'API_KEY_INVALID: API key not valid.' }),
    ).toBe(false);
    expect(
      isGeminiQuotaOrCreditError({ status: 400, message: 'INVALID_ARGUMENT: Bad audio format' }),
    ).toBe(false);
    expect(isGeminiQuotaOrCreditError(new Error('ETIMEDOUT'))).toBe(false);
    expect(isGeminiQuotaOrCreditError(new Error('Audio file not found'))).toBe(false);
  });
});
