-- One index for each order of the list, with the ID at the end: read forwards it is ascending, backwards descending.
create index quote_business_name_sort_idx on quote (lower(business_name), id);
create index quote_insured_value_sort_idx on quote (insured_value, id);
create index quote_annual_premium_sort_idx on quote (annual_premium, id);
create index quote_start_date_sort_idx on quote (start_date, id);
create index quote_valid_until_sort_idx on quote (valid_until, id);
