import type { Routes } from '@angular/router';
import { NewQuotePage } from './new/new-quote-page';
import { QuoteListPage } from './list/quote-list-page';
import { QuotePage } from './details/quote-page';

export const quotesRoutes: Routes = [
  { path: '', component: QuoteListPage },
  { path: 'new', component: NewQuotePage },
  { path: ':id', component: QuotePage },
];
