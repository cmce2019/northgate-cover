import { Component, computed, input, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AmountPipe } from '../../shared/amount.pipe';
import { DateTimePipe } from '../../shared/date-time.pipe';
import { DayPipe } from '../../shared/day.pipe';
import { HyphenBreaks } from '../../shared/hyphen-breaks';
import { NarrowRuler } from '../../shared/narrow';
import { ScrollShadow } from '../../shared/scroll-shadow';
import { StatusLabel } from '../../shared/status-label';
import type { Policy } from './policies-api';
import { MOVEMENT_TEXTS, VERSION_STATE_TEXTS, VERSION_STATE_TONES } from './policy-texts';

type VersionColumn = 'version' | 'from' | 'insuredValue' | 'annualPremium' | 'state';

const VERSION_COLUMNS: Record<VersionColumn, { heading: string; amount?: boolean }> = {
  version: { heading: 'Version' },
  from: { heading: 'From' },
  insuredValue: { heading: 'Insured value', amount: true },
  annualPremium: { heading: 'Annual premium', amount: true },
  state: { heading: 'State' },
};
const WIDE_ORDER: VersionColumn[] = ['version', 'from', 'insuredValue', 'annualPremium', 'state'];
/** In a narrow box: what matters first. */
const NARROW_ORDER: VersionColumn[] = ['from', 'annualPremium', 'state', 'insuredValue', 'version'];

@Component({
  selector: 'app-policy-history',
  imports: [
    AmountPipe,
    DateTimePipe,
    DayPipe,
    HyphenBreaks,
    NarrowRuler,
    RouterLink,
    ScrollShadow,
    StatusLabel,
  ],
  template: `
    <div class="card table-card">
      <h2 id="versions-heading">Versions</h2>
      @if (narrow() && versionsShadow.overflows()) {
        <p class="swipe">Swipe the table for insured value and version.</p>
      }
      <div class="measured">
        <div appNarrowRuler #ruler="appNarrowRuler"></div>
        <div appScrollShadow #versionsShadow="appScrollShadow">
          <div class="scroll" tabindex="0" role="region" aria-labelledby="versions-heading">
            <table aria-labelledby="versions-heading" [class.narrow]="narrow()">
              <thead>
                <tr>
                  @for (column of versionColumns(); track column.id) {
                    <th scope="col" [class.amount]="column.amount">{{ column.heading }}</th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (version of policy().versions; track version.number) {
                  <tr>
                    @for (column of versionColumns(); track column.id) {
                      <td [class.amount]="column.amount" [class.date]="column.id === 'from'">
                        @switch (column.id) {
                          @case ('version') {
                            {{ version.number }}
                          }
                          @case ('from') {
                            {{ version.effectiveFrom | day }}
                          }
                          @case ('insuredValue') {
                            {{ version.insuredValue | amount }}
                          }
                          @case ('annualPremium') {
                            {{ version.annualPremium | amount }}
                          }
                          @case ('state') {
                            <app-status-label
                              [text]="versionStateTexts[version.state]"
                              [tone]="versionStateTones[version.state]"
                            />
                          }
                        }
                      </td>
                    }
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
    <div class="card table-card">
      <h2 id="movements-heading">Premium movements</h2>
      @if (narrow() && movementsShadow.overflows()) {
        <p class="swipe">Swipe the table for reason and author.</p>
      }
      <div appScrollShadow #movementsShadow="appScrollShadow">
        <div class="scroll" tabindex="0" role="region" aria-labelledby="movements-heading">
          <table aria-labelledby="movements-heading" [class.narrow]="narrow()">
            <thead>
              <tr>
                <th scope="col">Type</th>
                <th scope="col">Effective date</th>
                <th scope="col" class="amount">Amount</th>
                <th scope="col">Reason</th>
                <th scope="col">Recorded</th>
              </tr>
            </thead>
            <tbody>
              @for (movement of policy().movements; track movement.id) {
                <tr>
                  <td>{{ movementTexts[movement.type] }}</td>
                  <td class="date">{{ movement.effectiveDate | day }}</td>
                  <td class="amount">{{ movement.amount | amount }}</td>
                  @if (movement.type === 'ISSUE') {
                    <td class="reason">
                      <a [routerLink]="['/quotes', policy().quoteId]" (focus)="reveal($event)">
                        Issued from quote
                      </a>
                    </td>
                  } @else {
                    <!-- Written by the directive: no space of the template shows next to the line breaks. -->
                    <td class="reason written" [appHyphenBreaks]="movement.reason"></td>
                  }
                  <td class="recorded">
                    {{ movement.recordedBy.name }}, {{ movement.recordedAt | dateTime }}
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    /* The table goes from one side of its card to the other. */
    .table-card {
      padding: 1.25rem 0 0;
    }
    h2,
    .swipe {
      padding-inline: min(1.25rem, 5.6vw);
    }
    .measured {
      position: relative;
    }
    .scroll {
      overflow-x: auto;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    th,
    td {
      padding: 0.875rem;
      border-bottom: 1px solid var(--mat-sys-outline-variant);
      text-align: left;
      vertical-align: middle;
    }
    tbody tr:last-child td {
      border-bottom: 0;
    }
    th {
      background: var(--mat-sys-surface-container);
      color: var(--mat-sys-on-surface-variant);
      font-size: 0.875rem;
      vertical-align: bottom;
    }
    .amount {
      text-align: right;
    }
    /* Not after the minus of an amount. */
    td.amount {
      white-space: nowrap;
    }
    .reason {
      min-width: 9rem;
    }
    /* The lines that the agent wrote stay. */
    .written {
      white-space: pre-wrap;
    }
    .recorded {
      font-size: 0.875rem;
    }
    /* On a phone the first columns are whole without scrolling. A date stays in one line. */
    .narrow th,
    .narrow td {
      padding: 0.75rem 0.5rem;
    }
    .narrow th:first-child,
    .narrow td:first-child {
      padding-left: 0.625rem;
    }
    .narrow td.date {
      white-space: nowrap;
    }
    table.narrow[aria-labelledby='versions-heading'] td {
      font-size: 0.875rem;
    }
    .narrow .recorded {
      min-width: 8rem;
    }
  `,
})
export class PolicyHistory {
  readonly policy = input.required<Policy>();

  private readonly ruler = viewChild(NarrowRuler);
  protected readonly narrow = computed(() => this.ruler()?.size()?.narrow ?? false);
  /** The headings and the cells are drawn from one list, so another order moves both in the document. */
  protected readonly versionColumns = computed(() =>
    (this.narrow() ? NARROW_ORDER : WIDE_ORDER).map((id) => ({ id, ...VERSION_COLUMNS[id] })),
  );

  protected readonly versionStateTones = VERSION_STATE_TONES;
  protected readonly versionStateTexts = VERSION_STATE_TEXTS;
  protected readonly movementTexts = MOVEMENT_TEXTS;

  /** Chromium leaves a link that gets the focus partly outside the box that scrolls. */
  protected reveal({ target }: Event): void {
    (target as HTMLElement).scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
}
