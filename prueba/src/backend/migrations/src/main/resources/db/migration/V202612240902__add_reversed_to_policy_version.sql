-- The default stays: during an update the previous version of the API still inserts rows without this column.
alter table policy_version add column reversed boolean not null default false;
