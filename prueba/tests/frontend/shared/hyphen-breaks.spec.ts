import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { HyphenBreaks } from '../../../src/frontend/src/app/shared/hyphen-breaks';

@Component({
  imports: [HyphenBreaks],
  template: '<p [appHyphenBreaks]="text()"></p>',
})
class Host {
  readonly text = signal('');
}

describe('HyphenBreaks', () => {
  async function render(text: string) {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.text.set(text);
    await fixture.whenStable();
    const paragraph = (fixture.nativeElement as HTMLElement).querySelector('p') as HTMLElement;
    const parts = paragraph.innerHTML.replaceAll('<wbr>', '|');
    return { text: paragraph.textContent, parts };
  }

  it('S18_AC4_lets_a_line_end_after_each_hyphen_of_an_id_in_every_browser', async () => {
    expect(await render('quote 019b4a5e-7c00-7abc')).toEqual({
      text: 'quote 019b4a5e-7c00-7abc',
      parts: 'quote 019b4a5e-|7c00-|7abc',
    });
  });

  it('S18_AC4_never_parts_the_minus_from_its_amount', async () => {
    expect((await render('refund of -€1.72 or -3')).parts).toBe('refund of -€1.72 or -3');
  });

  it('NFR1_AC1_shows_html_as_text', async () => {
    expect((await render('<b>b</b>')).parts).toBe('&lt;b&gt;b&lt;/b&gt;');
  });
});
