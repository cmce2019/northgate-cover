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

  it.each(['/api/v1/quotes', '/api/v1/policies?q=a', '/api/v1/agent'])(
    'E19_AC3_sends_the_token_with_%s',
    async (url) => {
      const { request } = await send(url);

      expect(request.request.headers.get('Authorization')).toBe('Bearer access-1');
    },
  );

  it.each([
    '/api/v1/health',
    '/login.json',
    '/auth/realms/northgate/protocol/openid-connect/token',
    'http://other.example.com/api/v1/quotes',
  ])('E19_AC3_sends_no_token_with_%s', async (url) => {
    const { request } = await send(url);

    expect(request.request.headers.has('Authorization')).toBe(false);
    expect(session.token).not.toHaveBeenCalled();
  });

  it.each([{ code: 'UNAUTHENTICATED' }, null, '<p>no</p>'])(
    'E19_AC5_ends_the_session_for_a_401_with_the_body_%s',
    async (body) => {
      const { request, failed } = await send('/api/v1/quotes');

      request.flush(body, { status: 401, statusText: 'Unauthorized' });

      expect(session.ended).toHaveBeenCalled();
      expect(failed).toHaveBeenCalledWith(ended);
    },
  );

  it('E19_AC5_keeps_the_session_for_a_403', async () => {
    const { request, failed } = await send('/api/v1/quotes');

    request.flush({ code: 'FORBIDDEN' }, { status: 403, statusText: 'Forbidden' });

    expect(session.ended).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'FORBIDDEN' }));
  });

  it('E19_AC5_does_not_end_the_session_for_a_401_of_the_health_check', async () => {
    const { request } = await send('/api/v1/health');

    request.flush(null, { status: 401, statusText: 'Unauthorized' });

    expect(session.ended).not.toHaveBeenCalled();
  });

  it('E19_AC3_sends_nothing_without_a_token_and_gives_the_page_the_error', async () => {
    session.token.mockRejectedValue(ended);

    const { request, failed } = await send('/api/v1/quotes');

    expect(request).toBeUndefined();
    expect(failed).toHaveBeenCalledWith(ended);
  });
});
