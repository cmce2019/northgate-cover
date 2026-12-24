import type { Routes } from '@angular/router';
import { FIELD_OPTIONS } from '../../shared/field-options';
import { NewQuotePage } from './new-quote-page';
import { QuotePage } from './quote-page';

export const quotesRoutes: Routes = [
  {
    path: '',
    providers: [FIELD_OPTIONS],
    children: [
      // Loaded when it is opened, so that no other page gets the grid.
      { path: '', loadComponent: () => import('./quote-list-page').then((m) => m.QuoteListPage) },
      { path: 'new', component: NewQuotePage },
      { path: ':id', component: QuotePage },
    ],
  },
];
