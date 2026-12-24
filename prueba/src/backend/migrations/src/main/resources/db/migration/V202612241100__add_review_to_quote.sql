-- The quotes stored before this migration need no review (A26).
alter table quote
    add column review_status varchar(20) default 'NOT_REQUIRED'
        constraint quote_review_status_required not null
        constraint quote_review_status_known
            check (review_status in ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'REJECTED')),
    add column review_comment varchar(500),
    add column reviewed_by_id varchar(255),
    add column reviewed_by_name varchar(255),
    add column reviewed_at timestamptz,
    add constraint quote_review_complete check (
        num_nonnulls(review_comment, reviewed_by_id, reviewed_by_name, reviewed_at)
            = case when review_status in ('APPROVED', 'REJECTED') then 4 else 0 end);

-- The reasons of a quote and the thresholds that applied to it. Written once, with the quote.
create table quote_review_reason (
    id uuid
        constraint quote_review_reason_id_required not null
        constraint quote_review_reason_pk primary key,
    quote_id uuid
        constraint quote_review_reason_quote_required not null
        constraint quote_review_reason_quote_fk references quote (id),
    code varchar(30)
        constraint quote_review_reason_code_required not null
        constraint quote_review_reason_code_known check (code in ('HIGH_VALUE', 'HIGH_RISK_BUSINESS')),
    threshold numeric(12, 2) constraint quote_review_reason_threshold_required not null,
    constraint quote_review_reason_once unique (quote_id, code)
);
