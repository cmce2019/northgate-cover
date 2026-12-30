import type { components } from '../../../api/schema';
import { formatAmount, groupThousands } from '../../../shared/amount.pipe';
import { formatDay } from '../../../shared/day.pipe';
import type { Policy } from '../policies-api';

export type EndorsementPreview = components['schemas']['EndorsementPreview'];
export type CancellationPreview = components['schemas']['CancellationPreview'];

/** An amount with its name, as it is written. */
export interface Money {
  label: string;
  amount: string;
}

/** One amount that the total is made of. */
interface Line {
  text: string;
  amount: string;
}

interface Common extends Money {
  number: string;
  /** The effective date, as it is written. */
  date: string;
  below: string;
  lines: Line[];
}

/** What the question before a change says. Every amount and date of it is one that the API gave. */
export type QuestionContent = Common &
  (
    | { kind: 'endorse'; rows: { name: string; before: string; after: string }[] }
    | { kind: 'cancel' }
  );

// Amounts are only looked at as text: their sign chooses the words, and nothing is calculated.
const isZero = (amount: string) => /^-?0\.00$/.test(amount);
const isNegative = (amount: string) => amount.startsWith('-') && !isZero(amount);
const unsigned = (amount: string) => formatAmount(amount.replace('-', ''));

/** With the other sign: what a cancellation gives back to the client has none. */
export function opposite(amount: string): string {
  if (isZero(amount)) {
    return '0.00';
  }
  return amount.startsWith('-') ? amount.slice(1) : `-${amount}`;
}

/** The money of an endorsement, from the amount of its movement. */
export function premiumText(amount: string): Money {
  let label = isNegative(amount) ? 'Premium to give back' : 'Additional premium';
  if (isZero(amount)) {
    label = 'No change in the premium';
  }
  return { label, amount: unsigned(amount) };
}

/** The money of a cancellation, from the sum of its movements. */
export function totalText(total: string): Money {
  const pays = !isNegative(total) && !isZero(total);
  return { label: pays ? 'Additional premium' : 'Total refund', amount: unsigned(total) };
}

/** The newest version that is not reversed. With its date, because it may be only scheduled. */
export function latestValueText({ versions }: Policy): string {
  const kept = versions.filter((version) => version.state !== 'REVERSED');
  const { insuredValue, effectiveFrom } = kept[kept.length - 1];
  return `Latest insured value: ${groupThousands(insuredValue)}, from ${formatDay(effectiveFrom)}`;
}

const reversedText = (date: string) => `Change from ${formatDay(date)}, reversed`;

export function endorsementQuestion(number: string, preview: EndorsementPreview): QuestionContent {
  const { before, after } = preview;
  return {
    kind: 'endorse',
    number,
    date: formatDay(preview.effectiveDate),
    ...premiumText(preview.amount),
    below: `For ${preview.daysRemaining} of ${preview.daysInTerm} days of the term`,
    lines: preview.reversals.map((reversal) => ({
      text: reversedText(reversal.effectiveDate),
      amount: formatAmount(reversal.amount),
    })),
    rows: [
      {
        name: 'Insured value',
        before: formatAmount(before.insuredValue),
        after: formatAmount(after.insuredValue),
      },
      {
        name: 'Annual premium',
        before: formatAmount(before.annualPremium),
        after: formatAmount(after.annualPremium),
      },
    ],
  };
}

export function cancellationQuestion(
  number: string,
  preview: CancellationPreview,
): QuestionContent {
  const days = preview.daysRemaining === 1 ? 'day' : 'days';
  const last = preview.lastDayWithCover;
  return {
    kind: 'cancel',
    number,
    date: formatDay(preview.effectiveDate),
    ...totalText(preview.total),
    below: last ? `Last day with cover: ${formatDay(last)}` : 'This policy never gives cover.',
    lines: [
      {
        text: `Premium of the ${preview.daysRemaining} ${days} without cover`,
        amount: formatAmount(opposite(preview.refund)),
      },
      ...preview.reversals.map((reversal) => ({
        text: reversedText(reversal.effectiveDate),
        amount: formatAmount(opposite(reversal.amount)),
      })),
    ],
  };
}

export function endorsedMessage(amount: string): string {
  const money = premiumText(amount);
  return `Endorsement saved. ${money.label}: ${money.amount}.`;
}

export function cancelledMessage(cancelledFrom: string, total: string): string {
  const money = totalText(total);
  return `Policy cancelled from ${formatDay(cancelledFrom)}. ${money.label}: ${money.amount}.`;
}
