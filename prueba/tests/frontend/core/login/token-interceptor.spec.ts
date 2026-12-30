import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { apiErrorInterceptor } from '../../../../src/frontend/src/app/core/errors/api-error';
import { Session } from '../../../../src/frontend/src/app/core/login/session';
import { tokenInterceptor } from '../../../../src/frontend/src/app/core/login/token-interceptor';

describe('tokenInterceptor', () => {
  const session = { token: vi.fn() };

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

  /** The request as the server gets it. */
  async function send(url: string) {
    TestBed.inject(HttpClient).get(url).subscribe();
    await Promise.resolve();
    await Promise.resolve();
    const [request] = TestBed.inject(HttpTestingController).match(url);
    return request;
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
    expect(api.request.headers.get('Authorization')).toBe('Bearer access-1');
    session.token.mockClear();

    const request = await send(url);

    expect(request.request.headers.get('Authorization')).toBe(header);
    expect(session.token).toHaveBeenCalledTimes(header === null ? 0 : 1);
  });
});
