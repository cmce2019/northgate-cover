import type { Routes } from '@angular/router';
import { PolicyPage } from './details/policy-page';
import { PolicySearchPage } from './list/policy-search-page';

export const policiesRoutes: Routes = [
  { path: '', component: PolicySearchPage },
  { path: ':id', component: PolicyPage },
];
