import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { apiErrorInterceptor } from '../../../../src/frontend/src/app/core/errors/api-error';
import { ServiceStatus } from '../../../../src/frontend/src/app/core/layout/service-status';

const UNAVAILABLE = 'The service is not available. Try again in a moment.';

describe('ServiceStatus', () => {
  function render() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([apiErrorInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    const fixture = TestBed.createComponent(ServiceStatus);
    fixture.detectChanges();
    return {
      request: TestBed.inject(HttpTestingController).expectOne('/api/v1/health'),
      text: () => {
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement)
          .querySelector('[role=status]')
          ?.textContent?.trim();
      },
      alert: () => {
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement)
          .querySelector('[role=alert]')
          ?.textContent?.trim();
      },
    };
  }

  afterEach(() => vi.useRealTimers());

  it('E01_AC2_shows_a_loading_state_until_the_first_answer', () => {
    expect(render().text()).toBe('Checking the service…');
  });

  it.each([
    [200, { status: 'UP' }, 'Service: available'],
    [200, { status: 'DOWN' }, 'Service: unavailable'],
    [503, { status: 'DOWN' }, 'Service: unavailable'],
    [503, '<html></html>', 'Service: unavailable'],
    [200, null, 'Service: unavailable'],
  ])('E01_AC2_E01_AC3_state_for_%s_%j', (status, body, state) => {
    const { request, text } = render();
    request.flush(body, { status, statusText: 'x' });
    expect(text()).toBe(state);
  });

  it('NFR2_AC6_shows_unavailable_when_the_answer_takes_more_than_10_seconds', () => {
    vi.useFakeTimers();
    const { request, text, alert } = render();
    vi.advanceTimersByTime(10_000);
    expect(request.cancelled).toBe(true);
    expect(text()).toBe('Service: unavailable');
    expect(alert()).toBe(UNAVAILABLE);
  });

  it.each<[string, (request: TestRequest) => void, string | undefined]>([
    ['no_answer', (request) => request.error(new ProgressEvent('error')), UNAVAILABLE],
    [
      'a_problem',
      (request) =>
        request.flush(
          { code: 'SERVICE_UNAVAILABLE', correlationId: 'abcd-1234' },
          { status: 503, statusText: 'x' },
        ),
      UNAVAILABLE,
    ],
    // DOWN is a state of the service, and needs no explanation.
    [
      'the_answer_down',
      (request) => request.flush({ status: 'DOWN' }, { status: 503, statusText: 'x' }),
      undefined,
    ],
  ])('NFR2_AC6_alert_for_%s', (_case, answer, message) => {
    const { request, text, alert } = render();

    answer(request);

    expect(text()).toBe('Service: unavailable');
    expect(alert()).toBe(message);
  });
});
