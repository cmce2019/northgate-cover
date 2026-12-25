import type { Tone } from '../../shared/status-label';
import type { Quote } from './quotes-api';

export const STATUS_TEXTS: Record<Quote['status'], string> = {
  READY: 'Ready',
  PENDING_REVIEW: 'Waiting for review',
  REJECTED: 'Rejected',
  EXPIRED: 'Expired',
  ISSUED: 'Issued',
};

export const STATUS_TONES: Record<Quote['status'], Tone> = {
  READY: 'ready',
  PENDING_REVIEW: 'waiting',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
  ISSUED: 'active',
};
