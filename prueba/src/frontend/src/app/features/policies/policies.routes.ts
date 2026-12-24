import type { Routes } from '@angular/router';
import { PolicySearchPage } from './search/policy-search-page';
import { PolicyPage } from './details/policy-page';

export const policiesRoutes: Routes = [
  { path: '', component: PolicySearchPage },
  { path: ':id', component: PolicyPage },
];
