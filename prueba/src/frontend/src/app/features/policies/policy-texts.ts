import type { Policy } from './policies-api';

export const MOVEMENT_TEXTS: Record<Policy['movements'][number]['type'], string> = {
  ISSUE: 'Issue',
  ENDORSEMENT: 'Endorsement',
  CANCELLATION: 'Cancellation',
};
