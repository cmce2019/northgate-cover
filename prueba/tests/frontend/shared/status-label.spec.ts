import { TestBed } from '@angular/core/testing';
import { StatusLabel } from '../../../src/frontend/src/app/shared/status-label';

describe('StatusLabel', () => {
  it('S18_AC3_shows_the_text_with_the_colour_of_its_tone', () => {
    const fixture = TestBed.createComponent(StatusLabel);
    fixture.componentRef.setInput('text', 'Waiting for review');
    fixture.componentRef.setInput('tone', 'waiting');
    fixture.detectChanges();

    const label = (fixture.nativeElement as HTMLElement).querySelector('span');
    expect(label?.textContent?.trim()).toBe('Waiting for review');
    expect(label?.getAttribute('data-tone')).toBe('waiting');
  });
});
