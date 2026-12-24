import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', loadComponent: () => import('./core/home/home').then((m) => m.Home) },
  {
    path: 'quotes',
    loadChildren: () => import('./features/quotes/quotes.routes').then((m) => m.quotesRoutes),
  },
  {
    path: 'policies',
    loadChildren: () => import('./features/policies/policies.routes').then((m) => m.policiesRoutes),
  },
];
