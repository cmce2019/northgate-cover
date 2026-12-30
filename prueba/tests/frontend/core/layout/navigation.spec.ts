import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Navigation } from '../../../../src/frontend/src/app/core/layout/navigation';
import { Session } from '../../../../src/frontend/src/app/core/login/session';
import { text } from '../../testing/page';

describe('Navigation', () => {
  function render(name: string, environment: string) {
    const session = {
      name: signal<string | null>(name),
      environment: signal<string | null>(environment),
    };
    TestBed.configureTestingModule({
      providers: [{ provide: Session, useValue: session }, provideRouter([])],
    });
    const fixture = TestBed.createComponent(Navigation);
    const header = () => {
      fixture.detectChanges();
      return fixture.nativeElement as HTMLElement;
    };
    return { session, header };
  }

  it('E26_AC1_E26_AC2_says_the_environment_as_text_with_and_without_a_session', () => {
    const { session, header } = render('Alba Marsh', '<b>Development</b>');
    expect(text(header())).toContain('Northgate Cover <b>Development</b>');
    session.name.set(null);
    expect(text(header())).toContain('Northgate Cover <b>Development</b>');

    session.environment.set(null);

    expect(text(header())).toBe('Northgate Cover Policies Quotes');
  });
});
