import type { Routes } from '@angular/router';
import { QuoteListPage } from './quote-list-page';
import { NewQuotePage } from './new/new-quote-page';
import { QuotePage } from './details/quote-page';

export const quotesRoutes: Routes = [
  { path: '', component: QuoteListPage },
  { path: 'new', component: NewQuotePage },
  { path: ':id', component: QuotePage },
];
