import type { Quote } from './quotes-api';

export const STATUS_TEXTS: Record<Quote['status'], string> = {
  READY: 'Ready',
  PENDING_REVIEW: 'Waiting for review',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  ISSUED: 'Issued',
};
