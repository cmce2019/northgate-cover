import type { components } from '../../api/schema';
import { formatAmount } from '../../shared/amount.pipe';
import { formatDay } from '../../shared/day.pipe';
import type { ApiError } from './api-error';

type ErrorCode = components['schemas']['ErrorCode'];
type FieldCode = components['schemas']['FieldError']['code'];

/** A code of the contract without a message here does not compile. */
const messages: Record<ErrorCode, (problem: ApiError) => string> = {
  VALIDATION_FAILED: () => 'Some values are not valid. Check them and try again.',
  MALFORMED_REQUEST: () => 'The request could not be read. Reload the page and try again.',
  IDEMPOTENCY_KEY_REQUIRED: () =>
    'The request was sent without its safety key. Reload the page and try again.',
  NOT_FOUND: () => 'What you asked for does not exist.',
  QUOTE_NOT_FOUND: () => 'This quote does not exist.',
  POLICY_NOT_FOUND: () => 'This policy does not exist.',
  METHOD_NOT_ALLOWED: () => 'This action is not possible here.',
  UNSUPPORTED_MEDIA_TYPE: () => 'The data was sent in a format that is not supported.',
  QUOTE_ALREADY_ISSUED: () => 'This quote already has a policy.',
  QUOTE_ALREADY_REVIEWED: () => 'This quote has already been reviewed.',
  CONCURRENT_CHANGE: () =>
    'Another change was saved at the same time. Reload the page and try again.',
  POLICY_CHANGED: () => 'The policy has changed since you opened it. Reload it and try again.',
  IF_MATCH_REQUIRED: () => 'The version of the policy was not sent. Reload it and try again.',
  INSURED_VALUE_OUT_OF_RANGE: ({ params: { min, max } }) =>
    min && max
      ? `The insured value must be from ${formatAmount(min)} to ${formatAmount(max)}.`
      : 'The insured value is outside the allowed range.',
  START_DATE_OUT_OF_RANGE: ({ params: { min, max } }) =>
    min && max
      ? `The start date must be from ${formatDay(min)} to ${formatDay(max)}.`
      : 'The start date is outside the allowed range.',
  QUOTE_EXPIRED: ({ params: { validUntil } }) =>
    validUntil
      ? `The last valid day of this quote was ${formatDay(validUntil)}. Create a new quote.`
      : 'This quote has expired. Create a new quote.',
  QUOTE_START_DATE_PASSED: ({ params: { startDate } }) =>
    startDate
      ? `The start date ${formatDay(startDate)} has passed. Create a new quote.`
      : 'The start date of this quote has passed. Create a new quote.',
  QUOTE_REVIEW_PENDING: () => 'This quote is waiting for review by another agent.',
  QUOTE_REJECTED: () => 'This quote was rejected in review.',
  REVIEW_NOT_REQUIRED: () => 'This quote does not need a review.',
  REVIEWER_IS_CREATOR: () => 'Another agent must review a quote that you created.',
  POLICY_CANCELLED: () => 'This policy is cancelled.',
  POLICY_EXPIRED: () => 'This policy has expired.',
  EFFECTIVE_DATE_OUT_OF_RANGE: ({ params: { min, max } }) =>
    min && max
      ? `The effective date must be from ${formatDay(min)} to ${formatDay(max)}.`
      : 'The effective date is outside the allowed range.',
  CHANGE_BEFORE_LATEST: ({ params: { latest } }) =>
    latest
      ? `The latest change takes effect on ${formatDay(latest)}. The new one cannot be earlier.`
      : 'The change cannot take effect before the latest change.',
  INSURED_VALUE_UNCHANGED: () => 'The new insured value is the same as the current one.',
  IDEMPOTENCY_KEY_REUSED: () =>
    'This request was already used for another change. Reload the page and try again.',
  UNAUTHENTICATED: () => 'Your session has ended. Log in again to continue.',
  FORBIDDEN: () =>
    'Your account cannot use Northgate Cover. Ask for access or log in as another agent.',
  RATE_LIMITED: () => 'Too many requests. Wait a moment and try again.',
  INTERNAL_ERROR: ({ correlationId }) =>
    `An unexpected error happened. Reference: ${correlationId}`,
  SERVICE_UNAVAILABLE: () => 'The service is not available. Try again in a moment.',
};

/** The page takes these texts from the field codes, never from the messages of the API. */
export const fieldMessages: Record<FieldCode, string> = {
  REQUIRED: 'This field is required.',
  TOO_LONG: 'This value is too long.',
  INVALID_FORMAT: 'This value does not have the right format.',
  INVALID_VALUE: 'This value is not valid.',
  OUT_OF_RANGE: 'This value is outside the allowed range.',
};

/** An amount says how to write it: "the right format" helps nobody with too many digits. */
export const amountFormatMessage =
  'Write at most 9 digits before the point and 2 after it. For example 600,000.00.';

export function messageFor(error: ApiError): string {
  // hasOwn: a code such as "constructor" must not find what every object inherits.
  return error.code !== null && Object.hasOwn(messages, error.code)
    ? messages[error.code as ErrorCode](error)
    : `Something went wrong. Reference: ${error.correlationId}`;
}
