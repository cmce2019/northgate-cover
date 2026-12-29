import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { apiErrorInterceptor } from '../../../../src/frontend/src/app/core/errors/api-error';
import { Session } from '../../../../src/frontend/src/app/core/login/session';
import { tokenInterceptor } from '../../../../src/frontend/src/app/core/login/token-interceptor';

describe('tokenInterceptor', () => {
  const ended = { kind: 'api-error', status: 401, code: 'UNAUTHENTICATED' };
  const session = { token: vi.fn(), ended: vi.fn(() => ended) };

  beforeEach(() => {
    vi.clearAllMocks();
    session.token.mockResolvedValue('access-1');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor, tokenInterceptor])),
        provideHttpClientTesting(),
        { provide: Session, useValue: session },
      ],
    });
  });

  /** The request as the server gets it, and what the page gets in the end. */
  async function send(url: string) {
    const failed = vi.fn();
    TestBed.inject(HttpClient).get(url).subscribe({ error: failed });
    await Promise.resolve();
    await Promise.resolve();
    const [request] = TestBed.inject(HttpTestingController).match(url);
    return { request, failed };
  }

  it.each([
    ['/api/v1/quotes', 'Bearer access-1'],
    ['/api/v1/policies?q=a', 'Bearer access-1'],
    ['/api/v1/agent', 'Bearer access-1'],
    ['/api/v1/health', null],
    ['/login.json', null],
    ['/auth/realms/northgate/protocol/openid-connect/token', null],
    ['http://other.example.com/api/v1/quotes', null],
  ])('E19_AC3_token_for_%s', async (url, header) => {
    // A token is sent: without this, a case without one would pass with nothing that sends it.
    const api = await send('/api/v1/quotes');
    expect(api.request.request.headers.get('Authorization')).toBe('Bearer access-1');
    session.token.mockClear();

    const { request } = await send(url);

    expect(request.request.headers.get('Authorization')).toBe(header);
    expect(session.token).toHaveBeenCalledTimes(header === null ? 0 : 1);
  });

  const unauthorized = { status: 401, statusText: 'Unauthorized' };

  it.each([
    ['the_body_of_the_api', '/api/v1/quotes', { code: 'UNAUTHENTICATED' }, unauthorized, 1, ended],
    ['no_body', '/api/v1/quotes', null, unauthorized, 1, ended],
    ['a_body_of_a_proxy', '/api/v1/quotes', '<p>no</p>', unauthorized, 1, ended],
    [
      'a_403',
      '/api/v1/quotes',
      { code: 'FORBIDDEN' },
      { status: 403, statusText: 'Forbidden' },
      0,
      expect.objectContaining({ code: 'FORBIDDEN' }),
    ],
    [
      'a_401_of_the_health_check',
      '/api/v1/health',
      null,
      unauthorized,
      0,
      expect.objectContaining({ status: 401 }),
    ],
  ])(
    'E19_AC5_ends_the_session_only_for_a_401_of_the_api_case_%s',
    async (_case, url, body, answer, ends, failure) => {
      // A 401 does end it: without this, a case that keeps it would pass with nothing that ends it.
      const first = await send('/api/v1/agent');
      first.request.flush(null, unauthorized);
      expect(session.ended).toHaveBeenCalledTimes(1);
      session.ended.mockClear();
      const { request, failed } = await send(url);

      request.flush(body, answer);

      expect(session.ended).toHaveBeenCalledTimes(ends);
      expect(failed).toHaveBeenCalledWith(failure);
    },
  );

  it('E19_AC3_sends_nothing_without_a_token_and_gives_the_page_the_error', async () => {
    session.token.mockRejectedValue(ended);

    const { request, failed } = await send('/api/v1/quotes');

    expect(request).toBeUndefined();
    expect(failed).toHaveBeenCalledWith(ended);
  });
});
