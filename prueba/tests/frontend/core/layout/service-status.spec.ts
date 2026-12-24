import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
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

  it('E01_AC2_shows_available_when_the_status_is_up', () => {
    const { request, text } = render();
    request.flush({ status: 'UP' });
    expect(text()).toBe('Service: available');
  });

  it.each([
    [200, { status: 'DOWN' }],
    [503, { status: 'DOWN' }],
    [503, '<html></html>'],
    [200, null],
  ])('E01_AC3_shows_unavailable_for_the_answer_%s_%j', (status, body) => {
    const { request, text } = render();
    request.flush(body, { status, statusText: 'x' });
    expect(text()).toBe('Service: unavailable');
  });

  it('NFR2_AC6_shows_unavailable_and_why_without_an_answer', () => {
    const { request, text, alert } = render();
    request.error(new ProgressEvent('error'));
    expect(text()).toBe('Service: unavailable');
    expect(alert()).toBe(UNAVAILABLE);
  });

  it('NFR2_AC6_shows_unavailable_when_the_answer_takes_more_than_10_seconds', () => {
    vi.useFakeTimers();
    const { request, text, alert } = render();
    vi.advanceTimersByTime(10_000);
    expect(request.cancelled).toBe(true);
    expect(text()).toBe('Service: unavailable');
    expect(alert()).toBe(UNAVAILABLE);
  });

  it('NFR2_AC6_shows_the_message_of_a_problem', () => {
    const { request, text, alert } = render();
    request.flush(
      { code: 'SERVICE_UNAVAILABLE', correlationId: 'abcd-1234' },
      { status: 503, statusText: 'x' },
    );
    expect(text()).toBe('Service: unavailable');
    expect(alert()).toBe(UNAVAILABLE);
  });

  it('NFR2_AC6_shows_only_the_state_for_the_answer_down', () => {
    const { request, alert } = render();
    request.flush({ status: 'DOWN' }, { status: 503, statusText: 'x' });
    expect(alert()).toBeUndefined();
  });
});
