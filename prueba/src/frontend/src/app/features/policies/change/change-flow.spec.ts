import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { apiErrorInterceptor } from '../../../core/errors/api-error';
import type { Policy, VersionedPolicy } from '../policies-api';
import { ChangeFlow } from './change-flow';

const RECORDED = {
  reason: 'New stock',
  recordedBy: { id: 'agent-b', name: 'Agent B' },
  recordedAt: '2026-12-23T09:15:30.123456Z',
};
const ISSUED = {
  id: 'p1',
  number: 'NC-000123',
  status: 'ACTIVE',
  movements: [
    { id: 'm1', type: 'ISSUE', effectiveDate: '2026-12-23', amount: '630.00', ...RECORDED },
  ],
} as unknown as Policy;
const ENDORSED = {
  ...ISSUED,
  movements: [
    ...ISSUED.movements,
    { id: 'm2', type: 'ENDORSEMENT', effectiveDate: '2027-06-24', amount: '376.96', ...RECORDED },
  ],
} as unknown as Policy;
const CANCELLED = { ...ENDORSED, status: 'CANCELLED', cancelledFrom: '2027-09-14' } as Policy;

const ENDORSEMENT = { insuredValue: '600000.00', effectiveDate: '2027-06-24', reason: 'New stock' };
const ENDORSEMENT_PREVIEW = {
  effectiveDate: '2027-06-24',
  daysRemaining: 182,
  daysInTerm: 365,
  before: { insuredValue: '300000.00', annualPremium: '630.00' },
  after: { insuredValue: '600000.00', annualPremium: '1386.00' },
  amount: '376.96',
};
const CANCELLATION = { effectiveDate: '2027-09-14', reason: 'Shop closed' };
const CANCELLATION_PREVIEW = {
  effectiveDate: '2027-09-14',
  daysRemaining: 100,
  daysInTerm: 365,
  lastDayWithCover: '2027-09-13',
  refund: '-379.73',
  reversals: [],
  total: '-379.73',
};

const URL = '/api/v1/policies/p1';
const KEY = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The service alone: no component is created, so nothing is drawn. */
function start() {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([apiErrorInterceptor])),
      provideHttpClientTesting(),
      ChangeFlow,
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const flow = TestBed.inject(ChangeFlow);
  const policies: VersionedPolicy[] = [];
  /** Each one in words, such as `saved endorse`, whatever the names of its fields are. */
  const steps: string[] = [];
  flow.policy.subscribe((policy) => policies.push(policy));
  flow.steps.subscribe((step) => steps.push(Object.values(step).filter(Boolean).join(' ')));
  const header = ({ request }: TestRequest, name: string) => request.headers.get(name);
  const refuse = (request: TestRequest, status: number, code: string) =>
    request.flush({ code, errors: [], params: {} }, { status, statusText: 'x' });
  /** An endorsement until its question is confirmed, and the request that saves it. */
  const confirmEndorsement = () => {
    flow.reviewEndorsement({ policy: ISSUED, etag: '"0"' }, ENDORSEMENT);
    http.expectOne(`${URL}/endorsements/preview`).flush(ENDORSEMENT_PREVIEW);
    flow.confirm();
    return http.expectOne(`${URL}/endorsements`);
  };
  return { http, flow, policies, steps, header, refuse, confirmEndorsement };
}

describe('ChangeFlow', () => {
  it('S42_AC1_endorses_from_the_preview_to_the_message', () => {
    const { http, flow, policies, steps, header } = start();

    flow.reviewEndorsement({ policy: ISSUED, etag: '"0"' }, ENDORSEMENT);
    expect(flow.saving()).toBe(true);
    const preview = http.expectOne(`${URL}/endorsements/preview`);
    expect(preview.request.body).toEqual(ENDORSEMENT);
    expect(header(preview, 'If-Match')).toBe('"0"');
    expect(header(preview, 'Idempotency-Key')).toBeNull();
    preview.flush(ENDORSEMENT_PREVIEW);
    expect(flow.saving()).toBe(false);
    expect(flow.question()?.content).toMatchObject({
      kind: 'endorse',
      number: 'NC-000123',
      date: '24 Jun 2027',
      label: 'Additional premium',
      amount: '€376.96',
    });
    http.expectNone(`${URL}/endorsements`);

    flow.confirm();
    expect(flow.question()).toBeUndefined();
    expect(flow.saving()).toBe(true);
    const change = http.expectOne(`${URL}/endorsements`);
    expect(change.request.body).toEqual(ENDORSEMENT);
    expect(header(change, 'If-Match')).toBe('"0"');
    expect(header(change, 'Idempotency-Key')).toMatch(KEY);
    expect([policies, steps, flow.saved()]).toEqual([[], [], undefined]);
    change.flush(ENDORSED, { headers: { ETag: '"1"' } });

    expect(policies).toEqual([{ policy: ENDORSED, etag: '"1"' }]);
    expect(steps).toEqual(['saved endorse']);
    expect(flow.saved()).toBe('Endorsement saved. Additional premium: €376.96.');
    expect(flow.saving()).toBe(false);
    expect(flow.failure()).toBeUndefined();
  });

  it('S42_AC1_cancels_from_the_preview_to_the_message', () => {
    const { http, flow, policies, steps, header } = start();

    flow.reviewCancellation({ policy: ENDORSED, etag: '"1"' }, CANCELLATION);
    const preview = http.expectOne(`${URL}/cancellation/preview`);
    expect(preview.request.body).toEqual(CANCELLATION);
    expect(header(preview, 'If-Match')).toBe('"1"');
    expect(header(preview, 'Idempotency-Key')).toBeNull();
    preview.flush(CANCELLATION_PREVIEW);
    expect(flow.question()?.content).toMatchObject({
      kind: 'cancel',
      number: 'NC-000123',
      date: '14 Sep 2027',
      label: 'Total refund',
      amount: '€379.73',
    });
    http.expectNone(`${URL}/cancellation`);

    flow.confirm();
    const change = http.expectOne(`${URL}/cancellation`);
    expect(change.request.body).toEqual(CANCELLATION);
    expect(header(change, 'If-Match')).toBe('"1"');
    expect(header(change, 'Idempotency-Key')).toMatch(KEY);
    expect([policies, steps, flow.saved()]).toEqual([[], [], undefined]);
    change.flush(CANCELLED, { headers: { ETag: '"2"' } });

    expect(policies).toEqual([{ policy: CANCELLED, etag: '"2"' }]);
    expect(steps).toEqual(['saved cancel']);
    expect(flow.saved()).toBe('Policy cancelled from 14 Sep 2027. Total refund: €379.73.');
    expect(flow.question()).toBeUndefined();
    expect(flow.saving()).toBe(false);
  });

  it('S42_AC1_says_rejected_with_the_form_and_loads_the_policy_again_only_when_asked', () => {
    const { http, flow, policies, steps, header, refuse, confirmEndorsement } = start();

    const first = confirmEndorsement();
    refuse(first, 412, 'POLICY_CHANGED');
    expect(steps).toEqual(['rejected endorse']);
    expect(flow.failure()?.error.code).toBe('POLICY_CHANGED');
    expect(flow.question()).toBeUndefined();
    expect(flow.reloadOffered()).toBe(true);
    http.expectNone(URL);

    flow.reload('p1');
    http.expectOne(URL).flush(ENDORSED, { headers: { ETag: '"7"' } });
    expect(policies).toEqual([{ policy: ENDORSED, etag: '"7"' }]);
    expect(flow.failure()).toBeUndefined();
    expect(flow.reloadOffered()).toBe(false);
    expect(steps).toEqual(['rejected endorse']);

    // Another change of the new policy, so another key.
    const second = confirmEndorsement();
    expect(header(second, 'Idempotency-Key')).toMatch(KEY);
    expect(header(second, 'Idempotency-Key')).not.toBe(header(first, 'Idempotency-Key'));
  });

  it('S42_AC1_opens_the_question_again_with_the_same_key_and_without_rejected_if_it_may_be_saved', () => {
    const { http, flow, steps, header, refuse, confirmEndorsement } = start();

    const first = confirmEndorsement();
    refuse(first, 503, 'SERVICE_UNAVAILABLE');
    expect(steps).toEqual([]);
    expect(flow.failure()?.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(flow.question()?.content.kind).toBe('endorse');

    flow.confirm();
    const second = http.expectOne(`${URL}/endorsements`);
    expect(header(second, 'Idempotency-Key')).toBe(header(first, 'Idempotency-Key'));
    expect(second.request.body).toEqual(ENDORSEMENT);
    second.flush(ENDORSED, { headers: { ETag: '"1"' } });
    expect(steps).toEqual(['saved endorse']);
  });

  it('S42_AC1_says_rejected_without_a_form_if_the_policy_cannot_be_loaded_again', () => {
    const { http, flow, policies, steps, refuse } = start();

    flow.reload('p1');
    refuse(http.expectOne(URL), 503, 'SERVICE_UNAVAILABLE');

    expect(steps).toEqual(['rejected']);
    expect(flow.failure()?.error.code).toBe('SERVICE_UNAVAILABLE');
    expect(policies).toEqual([]);
  });
});
