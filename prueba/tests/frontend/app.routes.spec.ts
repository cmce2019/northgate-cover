import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../src/frontend/src/app/app.routes';

describe('routes', () => {
  async function open(url: string) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter(routes)],
    });
    const harness = await RouterTestingHarness.create(url);
    harness.detectChanges();
    return {
      url: TestBed.inject(Router).url,
      page: harness.routeNativeElement as HTMLElement,
    };
  }

  it('S06_AC4_the_start_page_is_the_search', async () => {
    const { url, page } = await open('/');

    expect(url).toBe('/policies');
    expect(page.querySelector('h1')?.textContent).toBe('Policies');
  });

  it.each(['/any/page', '/any', '/policies/a/b', '/quotes/a/b'])(
    'S06_AC1_%s_says_that_the_page_does_not_exist',
    async (address) => {
      const { url, page } = await open(address);

      expect(url).toBe(address);
      expect(page.textContent).toContain('This page does not exist.');
      const link = page.querySelector('a');
      expect(link?.textContent?.trim()).toBe('Search policies');
      expect(link?.getAttribute('href')).toBe('/policies');
    },
  );
});
