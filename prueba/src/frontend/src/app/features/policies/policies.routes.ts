import type { Routes } from '@angular/router';
import { PolicyPage } from './policy-page';
import { PolicySearchPage } from './search/policy-search-page';

export const policiesRoutes: Routes = [
  { path: '', component: PolicySearchPage },
  { path: ':id', component: PolicyPage },
];
