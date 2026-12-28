import {
  afterNextRender,
  afterRenderEffect,
  Component,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  type OnChanges,
  type SimpleChanges,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { focusInPlace } from '../../../shared/in-sight';

const TEXT = 'This policy was updated. Reload to see the changes.';

/** The notice is at the lower edge of the window, so an element can be in the window and still behind it. */
export function isBehindNotice(element: Element): boolean {
  const notice = document.querySelector('app-updated-notice.shown');
  return !!notice && element.getBoundingClientRect().bottom > notice.getBoundingClientRect().top;
}

/**
 * Says that the policy has changed, in sight wherever the agent is. It takes no focus and moves nothing when it appears.
 * From then on, what gets the focus is not left behind it.
 */
@Component({
  selector: 'app-updated-notice',
  imports: [MatButton],
  host: { '[class.shown]': 'shown()' },
  // The status is always in the page: a screen reader is told of a text that comes into it.
  template: `
    <p role="status">{{ shown() ? text : '' }}</p>
    @if (shown()) {
      <button
        matButton="outlined"
        type="button"
        [disabled]="busy()"
        (focusin)="before = $event.relatedTarget"
        (click)="reload.emit()"
      >
        Reload policy
      </button>
    }
  `,
  styles: `
    :host {
      display: block;
      position: sticky;
      bottom: 0;
      z-index: 2;
    }
    :host.shown {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0.5rem 1rem;
      padding: 0.75rem 1rem;
      background: var(--app-card);
      border: 1px solid var(--app-main);
      border-radius: 0.5rem;
      box-shadow: 0 -0.25rem 0.75rem var(--app-more-shadow);
    }
    p {
      margin: 0;
    }
  `,
})
export class UpdatedNotice implements OnChanges {
  readonly shown = input(false);
  /** While a change is calculated or saved. */
  readonly busy = input(false);
  /** The policy of the page is no longer active. */
  readonly over = input(false);
  readonly reload = output();

  protected readonly text = TEXT;
  /** What had the focus before the button. */
  protected before: EventTarget | null = null;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  constructor() {
    afterRenderEffect((onCleanup) => {
      if (this.shown()) {
        onCleanup(this.keepClear());
      }
    });
  }

  /**
   * Gives the focus back when the notice goes away with its button. To be asked here: the button is still in the page
   * and may still have the focus.
   */
  ngOnChanges({ shown }: SimpleChanges): void {
    const goes = shown?.previousValue === true && !this.shown();
    if (!goes || this.over() || !this.host.contains(document.activeElement)) {
      return;
    }
    const before = this.before as HTMLElement | null;
    afterNextRender(
      () => {
        if (before?.isConnected) {
          focusInPlace(before);
        }
      },
      { injector: this.injector },
    );
  }

  /** Keeps what gets the focus out from behind the notice. The returned function undoes it. */
  private keepClear(): () => void {
    const root = document.documentElement;
    // Never less than what `styles.css` keeps free.
    const measure = () =>
      root.style.setProperty(
        'scroll-padding-bottom',
        `max(4rem, ${this.host.getBoundingClientRect().height}px + 0.5rem)`,
      );
    const inSight = ({ target }: FocusEvent) => {
      const element = target as HTMLElement;
      // The question is above the notice.
      if (this.host.contains(element) || element.closest('dialog')) {
        return;
      }
      if (isBehindNotice(element)) {
        element.scrollIntoView({ block: 'nearest', behavior: 'instant' });
      }
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(this.host);
    measure();
    document.addEventListener('focusin', inSight);
    return () => {
      sizes.disconnect();
      document.removeEventListener('focusin', inSight);
      root.style.removeProperty('scroll-padding-bottom');
    };
  }
}
