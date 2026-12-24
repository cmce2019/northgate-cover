create table quote (
    id uuid not null constraint quote_pk primary key,
    business_name varchar(200) not null,
    business_type varchar(20) not null,
    insured_value numeric(12, 2) not null constraint quote_insured_value_positive check (insured_value > 0),
    annual_premium numeric(12, 2) not null constraint quote_annual_premium_positive check (annual_premium > 0),
    loading_threshold numeric(12, 2) not null,
    minimum_premium numeric(12, 2) not null,
    -- Without a scale: a configured rate is kept as it is written and never rounded.
    rate_per_thousand numeric not null,
    loading_factor numeric not null,
    loading_applied boolean not null,
    minimum_applied boolean not null,
    start_date date not null,
    valid_until date not null,
    created_by_id varchar(255) not null,
    created_by_name varchar(255) not null,
    created_at timestamptz not null,
    version bigint not null
);
