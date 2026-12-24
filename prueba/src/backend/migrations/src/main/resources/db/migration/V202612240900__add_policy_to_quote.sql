-- A quote becomes at most one policy. No foreign key: modules do not read each other's tables.
alter table quote
    add column policy_id uuid constraint quote_policy_id_unique unique,
    add column policy_number varchar(20),
    add constraint quote_policy_id_and_number check ((policy_id is null) = (policy_number is null));
