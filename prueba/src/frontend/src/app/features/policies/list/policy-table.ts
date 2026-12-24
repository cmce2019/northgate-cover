import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { ReferenceData } from '../../../core/reference-data/reference-data';
import { DayPipe } from '../../../shared/day.pipe';
import type { PolicySearchResult } from '../policies-api';
import { STATUS_TEXTS } from '../policy-texts';

@Component({
  selector: 'app-policy-table',
  imports: [DayPipe, RouterLink],
  template: `
    <table>
      <thead>
        <tr>
          <th scope="col">Policy number</th>
          <th scope="col">Business name</th>
          <th scope="col">Business type</th>
          <th scope="col">Status</th>
          <th scope="col">Term start</th>
          <th scope="col">Term end</th>
        </tr>
      </thead>
      <tbody>
        @for (policy of policies(); track policy.id) {
          <tr>
            <td>
              <a [routerLink]="['/policies', policy.id]">{{ policy.number }}</a>
            </td>
            <td>{{ policy.businessName }}</td>
            <td>{{ typeNames().get(policy.businessType) ?? policy.businessType }}</td>
            <td>{{ statusTexts[policy.status] }}</td>
            <td>{{ policy.termStart | day }}</td>
            <td>{{ policy.termEnd | day }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
})
export class PolicyTable {
  readonly policies = input.required<PolicySearchResult['items']>();
  readonly businessTypes = input.required<ReferenceData['businessTypes']>();

  protected readonly statusTexts = STATUS_TEXTS;
  protected readonly typeNames = computed(
    () => new Map<string, string>(this.businessTypes().map((type) => [type.code, type.name])),
  );
}
