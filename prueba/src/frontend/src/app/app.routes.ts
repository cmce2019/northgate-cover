import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'policies' },
  {
    path: 'quotes',
    loadChildren: () => import('./features/quotes/quotes.routes').then((m) => m.quotesRoutes),
  },
  {
    path: 'policies',
    loadChildren: () => import('./features/policies/policies.routes').then((m) => m.policiesRoutes),
  },
  // Last: every address that no other route knows, also one inside a feature.
  {
    path: '**',
    loadComponent: () => import('./core/layout/not-found-page').then((m) => m.NotFoundPage),
  },
];
