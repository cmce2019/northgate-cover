import { Component, input } from '@angular/core';

/** What a status means. The theme gives each tone its colours, always next to the text. */
export type Tone = 'active' | 'ready' | 'waiting' | 'rejected' | 'cancelled' | 'expired';

@Component({
  selector: 'app-status-label',
  template: '<span class="status" [attr.data-tone]="tone()">{{ text() }}</span>',
})
export class StatusLabel {
  readonly text = input.required<string>();
  readonly tone = input.required<Tone>();
}
