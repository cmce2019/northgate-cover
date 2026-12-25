import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Navigation } from '../../../../src/frontend/src/app/core/layout/navigation';

@Component({ template: '' })
class Page {}

describe('Navigation', () => {
  /** The names of the links marked as current after opening the address. */
  async function currentAt(url: string) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([
          {
            path: 'quotes',
            children: [
              { path: '', component: Page },
              { path: ':id', component: Page },
            ],
          },
          { path: 'policies', component: Page },
          { path: '**', component: Page },
        ]),
      ],
    });
    const fixture = TestBed.createComponent(Navigation);
    await RouterTestingHarness.create(url);
    fixture.detectChanges();
    const header = fixture.nativeElement as HTMLElement;
    expect(header.querySelector('header')?.textContent).toContain('Northgate Cover');
    return Array.from(header.querySelectorAll('nav a[aria-current="page"]'), (link) =>
      link.textContent?.trim(),
    );
  }

  it.each([
    ['/quotes', ['Quotes']],
    ['/quotes/q1', ['Quotes']],
    ['/quotes?status=EXPIRED', ['Quotes']],
    ['/policies', ['Policies']],
    ['/any/page', []],
    ['/quotes/a/b', []],
  ])('S18_AC2_marks_the_section_of_%s', async (url, expected) => {
    expect(await currentAt(url)).toEqual(expected);
  });

  function renderHeader() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(Navigation);
    fixture.detectChanges();
    const request = TestBed.inject(HttpTestingController).expectOne('/api/v1/agent');
    const text = () => {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).textContent?.replace(/\s+/g, ' ').trim();
    };
    return { request, text };
  }

  it('S22_AC2_says_who_is_working_with_the_name_of_the_api_as_text', () => {
    const { request, text } = renderHeader();
    expect(text()).toBe('Northgate Cover Policies Quotes');

    request.flush({ id: 'agent-x', name: '<b>Zoë</b>' });

    expect(text()).toBe('Northgate Cover Policies Quotes Working as <b>Zoë</b>');
  });

  it('S22_AC2_shows_no_name_when_the_request_fails', () => {
    const { request, text } = renderHeader();

    request.flush(null, { status: 503, statusText: 'Unavailable' });

    expect(text()).toBe('Northgate Cover Policies Quotes');
  });
});
