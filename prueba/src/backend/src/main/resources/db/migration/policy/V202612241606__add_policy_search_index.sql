-- For the search by a part of the name or the number. One index with both columns: the condition is an "or", and
-- PostgreSQL uses an index only if both sides have one.
create extension if not exists pg_trgm;

create index policy_search_idx on policy using gin (business_name gin_trgm_ops, number gin_trgm_ops);
