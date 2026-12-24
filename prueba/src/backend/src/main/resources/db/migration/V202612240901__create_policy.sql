create sequence policy_number_seq;

create table policy (
    id uuid not null constraint policy_pk primary key,
    number varchar(20) not null constraint policy_number_unique unique,
    -- Without a foreign key: modules do not read each other's tables.
    quote_id uuid not null constraint policy_quote_id_unique unique,
    business_name varchar(200) not null,
    business_type varchar(20) not null,
    term_start date not null,
    term_end date not null,
    cancelled_from date,
    created_at timestamptz not null,
    version bigint not null
);

create table policy_version (
    id uuid not null constraint policy_version_pk primary key,
    policy_id uuid not null constraint policy_version_policy_fk references policy (id),
    number integer not null,
    insured_value numeric(12, 2) not null,
    annual_premium numeric(12, 2) not null,
    loading_threshold numeric(12, 2) not null,
    minimum_premium numeric(12, 2) not null,
    -- Without a scale, as in quote: a rate is kept as it was written.
    rate_per_thousand numeric not null,
    loading_factor numeric not null,
    loading_applied boolean not null,
    minimum_applied boolean not null,
    effective_from date not null,
    constraint policy_version_number_unique unique (policy_id, number)
);

create table premium_movement (
    id uuid not null constraint premium_movement_pk primary key,
    policy_id uuid not null constraint premium_movement_policy_fk references policy (id),
    -- The order in which the movements were recorded.
    number integer not null,
    type varchar(20) not null,
    effective_date date not null,
    amount numeric(12, 2) not null,
    reason varchar(1000) not null,
    recorded_by_id varchar(255) not null,
    recorded_by_name varchar(255) not null,
    recorded_at timestamptz not null,
    constraint premium_movement_number_unique unique (policy_id, number)
);

create table idempotency_record (
    id uuid not null constraint idempotency_record_pk primary key,
    agent_id varchar(255) not null,
    idempotency_key uuid not null,
    operation varchar(30) not null,
    request_hash varchar(64) not null,
    policy_id uuid not null constraint idempotency_record_policy_fk references policy (id),
    created_at timestamptz not null,
    constraint idempotency_record_agent_key_unique unique (agent_id, idempotency_key)
);

-- A premium movement is the audit trail: it is only ever added (NFR1).
create function reject_premium_movement_change() returns trigger language plpgsql as $$
begin
    raise exception 'premium_movement only accepts new rows: % is not allowed', tg_op
        using errcode = 'restrict_violation';
end;
$$;

create trigger premium_movement_no_update_or_delete
    before update or delete on premium_movement
    for each row execute function reject_premium_movement_change();

create trigger premium_movement_no_truncate
    before truncate on premium_movement
    for each statement execute function reject_premium_movement_change();
