import type { Routes } from '@angular/router';
import { NewQuotePage } from './new-quote-page';
import { QuotePage } from './quote-page';

export const quotesRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'new' },
  { path: 'new', component: NewQuotePage },
  { path: ':id', component: QuotePage },
];
