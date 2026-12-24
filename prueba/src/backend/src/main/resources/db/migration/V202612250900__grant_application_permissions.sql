-- What the user of the backend may do, so that it cannot change the history (S16). Table by table: never a
-- permission for all tables. A migration that adds a table gives its own and adds it to the list of S16.
grant select, insert on quote to northgate_app;
grant update (review_status, review_comment, reviewed_by_id, reviewed_by_name, reviewed_at, policy_id, policy_number,
    version) on quote to northgate_app;

grant select, insert on policy to northgate_app;
grant update (cancelled_from, version) on policy to northgate_app;

grant select, insert on policy_version to northgate_app;
grant update (reversed) on policy_version to northgate_app;

grant select, insert on quote_review_reason to northgate_app;
grant select, insert on premium_movement to northgate_app;
grant select, insert on idempotency_record to northgate_app;

grant usage on sequence policy_number_seq to northgate_app;
