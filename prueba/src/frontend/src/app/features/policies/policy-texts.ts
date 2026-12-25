import type { Tone } from '../../shared/status-label';
import type { Policy } from './policies-api';

export const STATUS_TEXTS: Record<Policy['status'], string> = {
  ACTIVE: 'Active',
  CANCELLED: 'Cancelled',
  EXPIRED: 'Expired',
};

export const MOVEMENT_TEXTS: Record<Policy['movements'][number]['type'], string> = {
  ISSUE: 'Issue',
  ENDORSEMENT: 'Endorsement',
  CANCELLATION: 'Cancellation',
};

export const VERSION_STATE_TEXTS: Record<Policy['versions'][number]['state'], string> = {
  IN_FORCE: 'In force',
  SCHEDULED: 'Scheduled',
  NOT_IN_FORCE: 'Not in force',
  REVERSED: 'Reversed',
};

export const STATUS_TONES: Record<Policy['status'], Tone> = {
  ACTIVE: 'active',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
};

export const VERSION_STATE_TONES: Record<Policy['versions'][number]['state'], Tone> = {
  IN_FORCE: 'active',
  SCHEDULED: 'expired',
  NOT_IN_FORCE: 'cancelled',
  REVERSED: 'cancelled',
};
