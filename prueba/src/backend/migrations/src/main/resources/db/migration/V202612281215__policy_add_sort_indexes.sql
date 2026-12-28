-- One index for each order of the search, with the ID at the end: read forwards it is ascending, backwards descending.
-- The order by number has policy_number_unique.
create index policy_business_name_sort_idx on policy (lower(business_name), id);
create index policy_term_start_sort_idx on policy (term_start, id);
create index policy_term_end_sort_idx on policy (term_end, id);
