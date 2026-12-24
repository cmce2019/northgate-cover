import type { Routes } from '@angular/router';
import { NewQuotePage } from './new/new-quote-page';
import { QuotePage } from './details/quote-page';

export const quotesRoutes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'new' },
  { path: 'new', component: NewQuotePage },
  { path: ':id', component: QuotePage },
];
