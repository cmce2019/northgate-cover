import {
  CellStyleModule,
  ClientSideRowModelModule,
  RowAutoHeightModule,
  themeQuartz,
  type GridOptions,
} from 'ag-grid-community';

/** Only the ones in use, so that the file of the lists stays small. */
export const MODULES = [ClientSideRowModelModule, RowAutoHeightModule, CellStyleModule];

/** The colours and the font of the theme of the application. */
export const THEME = themeQuartz.withParams({
  accentColor: 'var(--mat-sys-primary)',
  backgroundColor: 'var(--mat-sys-surface-container-lowest)',
  foregroundColor: 'var(--mat-sys-on-surface)',
  headerBackgroundColor: 'var(--mat-sys-surface-container)',
  headerTextColor: 'var(--mat-sys-on-surface-variant)',
  headerFontWeight: 600,
  borderColor: 'var(--mat-sys-outline-variant)',
  rowHoverColor: 'var(--mat-sys-surface-container-low)',
  fontFamily: 'system-ui, sans-serif',
  fontSize: '1rem',
  headerFontSize: '0.875rem',
  cellHorizontalPadding: '0.75rem',
  wrapperBorderRadius: '0.75rem',
});

export const OPTIONS: GridOptions = {
  domLayout: 'autoHeight',
  // The rows and columns on the screen are in the order of the document, and all of them are there.
  ensureDomOrder: true,
  suppressRowVirtualisation: true,
  suppressColumnVirtualisation: true,
  suppressMovableColumns: true,
  // One stop of Tab for all the headers and one for the cells: the arrows move between them. Tab leaves the grid.
  tabToNextHeader: () => false,
  suppressMultiSort: true,
  tabToNextCell: () => false,
  defaultColDef: {
    flex: 1,
    sortable: false,
    resizable: false,
    editable: false,
    wrapText: true,
    autoHeight: true,
    // The wrapper gives the header room for two lines. `autoHeaderHeight` would measure it and change it in a
    // `ResizeObserver`, which writes an error in the console with a large text.
    wrapHeaderText: true,
  },
};
