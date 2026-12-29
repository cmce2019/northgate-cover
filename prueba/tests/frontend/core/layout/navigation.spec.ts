import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Session } from '../../../../src/frontend/src/app/core/login/session';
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
        { provide: Session, useValue: { name: signal(null), environment: signal(null) } },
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

  function renderHeader(name: string | null, environment: string | null = null) {
    const session = {
      name: signal(name),
      environment: signal(environment),
      logOut: vi.fn(),
    };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: Session, useValue: session },
      ],
    });
    const fixture = TestBed.createComponent(Navigation);
    const header = fixture.nativeElement as HTMLElement;
    const text = () => {
      fixture.detectChanges();
      return header.textContent?.replace(/\s+/g, ' ').trim();
    };
    return { session, header, text };
  }

  it('E19_AC4_says_who_is_working_with_the_name_of_the_login_as_text_without_asking_the_api', () => {
    const { text } = renderHeader('<b>Zoë</b>');

    expect(text()).toBe('Northgate Cover Policies Quotes Working as <b>Zoë</b> Log out');
    TestBed.inject(HttpTestingController).expectNone(() => true);
  });

  it('E19_AC4_keeps_the_name_and_log_out_together', () => {
    const { header, text } = renderHeader('Alba Marsh');
    text();

    const inTheSameBox = Array.from(header.querySelectorAll('.who > *'), (child) => child.tagName);

    expect(inTheSameBox).toEqual(['P', 'BUTTON']);
  });

  it('E19_AC4_logs_out', () => {
    const { session, header, text } = renderHeader('Alba Marsh');
    text();

    header.querySelector('button')?.click();

    expect(session.logOut).toHaveBeenCalled();
  });

  it('E19_AC4_has_neither_a_name_nor_log_out_without_a_session', () => {
    const { session, text } = renderHeader('Alba Marsh');
    text();

    session.name.set(null);

    expect(text()).toBe('Northgate Cover Policies Quotes');
  });

  it('E26_AC1_says_the_environment_next_to_Northgate_Cover_with_and_without_a_session', () => {
    const { session, text } = renderHeader('Alba Marsh', 'Development');

    expect(text()).toBe(
      'Northgate Cover Development Policies Quotes Working as Alba Marsh Log out',
    );
    session.name.set(null);
    expect(text()).toBe('Northgate Cover Development Policies Quotes');
  });

  it('E26_AC2_says_nothing_more_without_an_environment', () => {
    const { session, header, text } = renderHeader(null, 'Development');
    expect(text()).toBe('Northgate Cover Development Policies Quotes');
    const elements = header.querySelectorAll('.brand *').length;

    session.environment.set(null);

    expect(text()).toBe('Northgate Cover Policies Quotes');
    expect(header.querySelectorAll('.brand *').length).toBe(elements - 1);
  });

  it('E26_AC2_shows_the_environment_as_text_never_as_HTML', () => {
    const { header, text } = renderHeader(null, '<b>x</b>');

    expect(text()).toBe('Northgate Cover <b>x</b> Policies Quotes');
    expect(header.querySelector('b')).toBeNull();
  });
});
