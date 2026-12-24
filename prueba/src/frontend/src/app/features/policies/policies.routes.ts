import type { Routes } from '@angular/router';
import { PolicyPage } from './policy-page';

export const policiesRoutes: Routes = [{ path: ':id', component: PolicyPage }];
