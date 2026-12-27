import type { Routes } from '@angular/router';
import { FIELD_OPTIONS } from '../../shared/field-options';
import { PolicyPage } from './details/policy-page';

export const policiesRoutes: Routes = [
  {
    path: '',
    providers: [FIELD_OPTIONS],
    children: [
      // Loaded when it is opened, so that no other page gets the grid.
      {
        path: '',
        loadComponent: () => import('./list/policy-search-page').then((m) => m.PolicySearchPage),
      },
      { path: ':id', component: PolicyPage },
    ],
  },
];
