import { Pipe, type PipeTransform } from '@angular/core';
import { formatDay } from './day.pipe';

/**
 * `2026-12-23T09:15:30.123456Z` as `23 Dec 2026, 09:15 UTC`. The API gives instants in UTC, and they are read as text,
 * so the time zone of the browser changes nothing.
 */
export function formatDateTime(instant: string): string {
  const [date, time] = instant.split('T');
  return `${formatDay(date)}, ${time.slice(0, 5)} UTC`;
}

@Pipe({ name: 'dateTime' })
export class DateTimePipe implements PipeTransform {
  transform(instant: string): string {
    return formatDateTime(instant);
  }
}
