import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { ServiceStatus } from '../../../../src/frontend/src/app/core/layout/service-status';

describe('ServiceStatus', () => {
  function render() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(ServiceStatus);
    fixture.detectChanges();
    return {
      request: TestBed.inject(HttpTestingController).expectOne('/api/v1/health'),
      text: () => {
        fixture.detectChanges();
        return (fixture.nativeElement as HTMLElement).textContent?.trim();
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

  it('E01_AC3_shows_unavailable_without_an_answer', () => {
    const { request, text } = render();
    request.error(new ProgressEvent('error'));
    expect(text()).toBe('Service: unavailable');
  });

  it('E01_AC3_shows_unavailable_when_the_answer_takes_more_than_10_seconds', () => {
    vi.useFakeTimers();
    const { request, text } = render();
    vi.advanceTimersByTime(10_000);
    expect(request.cancelled).toBe(true);
    expect(text()).toBe('Service: unavailable');
  });
});
