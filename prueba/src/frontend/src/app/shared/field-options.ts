import type { Provider } from '@angular/core';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS } from '@angular/material/form-field';

/**
 * An outlined box without room for a hint or error of its own: ours are below it. Given in the lazy routes, so that the
 * first load does not get the field of Material.
 */
export const FIELD_OPTIONS: Provider = {
  provide: MAT_FORM_FIELD_DEFAULT_OPTIONS,
  useValue: { appearance: 'outline', subscriptSizing: 'dynamic' },
};
