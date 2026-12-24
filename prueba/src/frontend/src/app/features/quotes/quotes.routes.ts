import type { Routes } from '@angular/router';
import { FIELD_OPTIONS } from '../../shared/field-options';
import { NewQuotePage } from './new-quote-page';
import { QuoteListPage } from './quote-list-page';
import { QuotePage } from './quote-page';

export const quotesRoutes: Routes = [
  {
    path: '',
    providers: [FIELD_OPTIONS],
    children: [
      { path: '', component: QuoteListPage },
      { path: 'new', component: NewQuotePage },
      { path: ':id', component: QuotePage },
    ],
  },
];
