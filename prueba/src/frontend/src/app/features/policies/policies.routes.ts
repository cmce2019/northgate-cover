import type { Routes } from '@angular/router';
import { FIELD_OPTIONS } from '../../shared/field-options';
import { PolicyPage } from './policy-page';
import { PolicySearchPage } from './search/policy-search-page';

export const policiesRoutes: Routes = [
  {
    path: '',
    providers: [FIELD_OPTIONS],
    children: [
      { path: '', component: PolicySearchPage },
      { path: ':id', component: PolicyPage },
    ],
  },
];
