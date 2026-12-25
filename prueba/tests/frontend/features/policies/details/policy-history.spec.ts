import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Policy } from '../../../../../src/frontend/src/app/features/policies/policies-api';
import { PolicyHistory } from '../../../../../src/frontend/src/app/features/policies/details/policy-history';

const VERSION = {
  number: 1,
  insuredValue: '300000.00',
  annualPremium: '630.00',
  effectiveFrom: '2026-12-23',
  state: 'IN_FORCE' as const,
  rating: {
    ratePerThousand: '2.10',
    loadingThreshold: '500000.00',
    loadingFactor: '1.10',
    minimumPremium: '150.00',
    loadingApplied: false,
    minimumApplied: false,
  },
};
const MOVEMENT = {
  id: 'm1',
  type: 'ISSUE',
  effectiveDate: '2026-12-23',
  amount: '630.00',
  reason: 'Issued from quote q1',
  recordedBy: { id: 'agent-b', name: 'Agent B' },
  recordedAt: '2026-12-23T09:15:30.123456Z',
} as const;
const POLICY: Policy = {
  id: 'p1',
  number: 'NC-000123',
  quoteId: 'q1',
  businessName: 'Corner Shop',
  businessType: 'RETAIL_SHOP',
  status: 'ACTIVE',
  termStart: '2026-12-23',
  termEnd: '2027-12-22',
  premiumInForce: '630.00',
  versions: [VERSION],
  movements: [
    MOVEMENT,
    { ...MOVEMENT, id: 'm2', type: 'CANCELLATION', amount: '-379.73', reason: 'a\n<b>b</b>' },
  ],
};

describe('PolicyHistory', () => {
  afterEach(() => vi.restoreAllMocks());

  function render(policy: Policy = POLICY) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PolicyHistory);
    fixture.componentRef.setInput('policy', policy);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  /** The texts of the cells of each row of the table that this heading names, header first. */
  function rows(page: HTMLElement, heading: string): string[][] {
    const title = Array.from(page.querySelectorAll('h2')).find(
      (element) => element.textContent?.trim() === heading,
    );
    const table = page.querySelector(`table[aria-labelledby="${title?.id}"]`) as HTMLTableElement;
    return Array.from(table.rows, (row) =>
      Array.from(row.cells, (cell) => cell.textContent?.trim() ?? ''),
    );
  }

  it('R05_AC1_shows_the_versions_with_their_state', () => {
    expect(rows(render(), 'Versions')).toEqual([
      ['Version', 'From', 'Insured value', 'Annual premium', 'State'],
      ['1', '23 Dec 2026', '€300,000.00', '€630.00', 'In force'],
    ]);
  });

  it('R05_AC2_shows_the_state_that_the_api_gives_each_version', () => {
    const states = ['IN_FORCE', 'SCHEDULED', 'NOT_IN_FORCE', 'REVERSED'] as const;
    const versions = states.map((state, index) => ({ ...VERSION, number: index + 1, state }));

    const shown = rows(render({ ...POLICY, versions }), 'Versions').slice(1);

    expect(shown.map((cells) => cells.at(-1))).toEqual([
      'In force',
      'Scheduled',
      'Not in force',
      'Reversed',
    ]);
  });

  it('NFR1_AC1_shows_each_movement_with_its_reason_its_author_and_its_time', () => {
    const audit = 'Agent B, 23 Dec 2026, 09:15 UTC';

    expect(rows(render(), 'Premium movements')).toEqual([
      ['Type', 'Effective date', 'Amount', 'Reason', 'Recorded'],
      ['Issue', '23 Dec 2026', '€630.00', 'Issued from quote', audit],
      ['Cancellation', '23 Dec 2026', '-€379.73', 'a\n<b>b</b>', audit],
    ]);
  });

  it('S22_AC6_links_the_reason_of_an_issue_to_the_quote_without_its_id', () => {
    const links = render().querySelectorAll('tbody a');

    expect(Array.from(links, (link) => link.getAttribute('href'))).toEqual(['/quotes/q1']);
  });

  it('S22_AC6_shows_the_state_of_a_version_as_a_label', () => {
    const label = render().querySelector('tbody .status');

    expect(label?.getAttribute('data-tone')).toBe('active');
  });

  it('S22_AC8_moves_the_columns_of_the_versions_in_a_narrow_box', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(328);
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(PolicyHistory);
    fixture.componentRef.setInput('policy', POLICY);
    fixture.autoDetectChanges();
    await fixture.whenStable();

    expect(rows(fixture.nativeElement as HTMLElement, 'Versions')).toEqual([
      ['From', 'Annual premium', 'State', 'Insured value', 'Version'],
      ['23 Dec 2026', '€630.00', 'In force', '€300,000.00', '1'],
    ]);
  });

  it('NFR1_AC1_shows_html_in_a_reason_as_text', () => {
    expect(render().querySelector('b')).toBeNull();
  });

  it('R05_AC1_names_each_table_with_its_heading_and_gives_every_column_a_header', () => {
    const page = render();

    expect(page.querySelectorAll('table[aria-labelledby]')).toHaveLength(2);
    expect(page.querySelectorAll('th:not([scope="col"])')).toHaveLength(0);
  });

  it('S18_AC5_the_keyboard_reaches_the_box_that_scrolls_each_table', () => {
    const boxes = Array.from(render().querySelectorAll('[role=region]'), (box) => [
      box.getAttribute('tabindex'),
      box.getAttribute('aria-labelledby'),
      box.querySelector('table') !== null,
    ]);

    expect(boxes).toEqual([
      ['0', 'versions-heading', true],
      ['0', 'movements-heading', true],
    ]);
  });
});
