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
});
