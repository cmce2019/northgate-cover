-- A database of the version before S21 (commit 3286c42), with invented data. Made by pg_dump --inserts after ./run.sh and
-- four requests: two quotes, a policy and an endorsement. Never change it to make a test pass: it stands for the data of a user.
SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
COMMENT ON EXTENSION pg_trgm IS 'text similarity measurement and index searching based on trigrams';
CREATE FUNCTION public.reject_premium_movement_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
    raise exception 'premium_movement only accepts new rows: % is not allowed', tg_op
        using errcode = 'restrict_violation';
end;
$$;
ALTER FUNCTION public.reject_premium_movement_change() OWNER TO northgate;
SET default_tablespace = '';
SET default_table_access_method = heap;
CREATE TABLE public.flyway_schema_history (
    installed_rank integer NOT NULL,
    version character varying(50),
    description character varying(200) NOT NULL,
    type character varying(20) NOT NULL,
    script character varying(1000) NOT NULL,
    checksum integer,
    installed_by character varying(100) NOT NULL,
    installed_on timestamp without time zone DEFAULT now() NOT NULL,
    execution_time integer NOT NULL,
    success boolean NOT NULL
);
ALTER TABLE public.flyway_schema_history OWNER TO northgate;
CREATE TABLE public.idempotency_record (
    id uuid NOT NULL,
    agent_id character varying(255) NOT NULL,
    idempotency_key uuid NOT NULL,
    operation character varying(30) NOT NULL,
    request_hash character varying(64) NOT NULL,
    policy_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL
);
ALTER TABLE public.idempotency_record OWNER TO northgate;
CREATE TABLE public.policy (
    id uuid NOT NULL,
    number character varying(20) NOT NULL,
    quote_id uuid NOT NULL,
    business_name character varying(200) NOT NULL,
    business_type character varying(20) NOT NULL,
    term_start date NOT NULL,
    term_end date NOT NULL,
    cancelled_from date,
    created_at timestamp with time zone NOT NULL,
    version bigint NOT NULL
);
ALTER TABLE public.policy OWNER TO northgate;
CREATE SEQUENCE public.policy_number_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;
ALTER SEQUENCE public.policy_number_seq OWNER TO northgate;
CREATE TABLE public.policy_version (
    id uuid NOT NULL,
    policy_id uuid NOT NULL,
    number integer NOT NULL,
    insured_value numeric(12,2) NOT NULL,
    annual_premium numeric(12,2) NOT NULL,
    loading_threshold numeric(12,2) NOT NULL,
    minimum_premium numeric(12,2) NOT NULL,
    rate_per_thousand numeric NOT NULL,
    loading_factor numeric NOT NULL,
    loading_applied boolean NOT NULL,
    minimum_applied boolean NOT NULL,
    effective_from date NOT NULL,
    reversed boolean DEFAULT false NOT NULL
);
ALTER TABLE public.policy_version OWNER TO northgate;
CREATE TABLE public.premium_movement (
    id uuid NOT NULL,
    policy_id uuid NOT NULL,
    number integer NOT NULL,
    type character varying(20) NOT NULL,
    effective_date date NOT NULL,
    amount numeric(12,2) NOT NULL,
    reason character varying(1000) NOT NULL,
    recorded_by_id character varying(255) NOT NULL,
    recorded_by_name character varying(255) NOT NULL,
    recorded_at timestamp with time zone NOT NULL
);
ALTER TABLE public.premium_movement OWNER TO northgate;
CREATE TABLE public.quote (
    id uuid NOT NULL,
    business_name character varying(200) NOT NULL,
    business_type character varying(20) NOT NULL,
    insured_value numeric(12,2) NOT NULL,
    annual_premium numeric(12,2) NOT NULL,
    loading_threshold numeric(12,2) NOT NULL,
    minimum_premium numeric(12,2) NOT NULL,
    rate_per_thousand numeric NOT NULL,
    loading_factor numeric NOT NULL,
    loading_applied boolean NOT NULL,
    minimum_applied boolean NOT NULL,
    start_date date NOT NULL,
    valid_until date NOT NULL,
    created_by_id character varying(255) NOT NULL,
    created_by_name character varying(255) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    version bigint NOT NULL,
    policy_id uuid,
    policy_number character varying(20),
    review_status character varying(20) DEFAULT 'NOT_REQUIRED'::character varying CONSTRAINT quote_review_status_required NOT NULL,
    review_comment character varying(500),
    reviewed_by_id character varying(255),
    reviewed_by_name character varying(255),
    reviewed_at timestamp with time zone,
    CONSTRAINT quote_annual_premium_positive CHECK ((annual_premium > (0)::numeric)),
    CONSTRAINT quote_insured_value_positive CHECK ((insured_value > (0)::numeric)),
    CONSTRAINT quote_policy_id_and_number CHECK (((policy_id IS NULL) = (policy_number IS NULL))),
    CONSTRAINT quote_review_complete CHECK ((num_nonnulls(review_comment, reviewed_by_id, reviewed_by_name, reviewed_at) =
CASE
    WHEN ((review_status)::text = ANY ((ARRAY['APPROVED'::character varying, 'REJECTED'::character varying])::text[])) THEN 4
    ELSE 0
END)),
    CONSTRAINT quote_review_status_known CHECK (((review_status)::text = ANY ((ARRAY['NOT_REQUIRED'::character varying, 'PENDING'::character varying, 'APPROVED'::character varying, 'REJECTED'::character varying])::text[])))
);
ALTER TABLE public.quote OWNER TO northgate;
CREATE TABLE public.quote_review_reason (
    id uuid CONSTRAINT quote_review_reason_id_required NOT NULL,
    quote_id uuid CONSTRAINT quote_review_reason_quote_required NOT NULL,
    code character varying(30) CONSTRAINT quote_review_reason_code_required NOT NULL,
    threshold numeric(12,2) CONSTRAINT quote_review_reason_threshold_required NOT NULL,
    CONSTRAINT quote_review_reason_code_known CHECK (((code)::text = ANY ((ARRAY['HIGH_VALUE'::character varying, 'HIGH_RISK_BUSINESS'::character varying])::text[])))
);
ALTER TABLE public.quote_review_reason OWNER TO northgate;
INSERT INTO public.flyway_schema_history VALUES (1, '202612232100', 'create quote', 'SQL', 'V202612232100__create_quote.sql', 1903802883, 'northgate', '2026-12-24 18:32:06.520186', 7, true);
INSERT INTO public.flyway_schema_history VALUES (2, '202612240900', 'add policy to quote', 'SQL', 'V202612240900__add_policy_to_quote.sql', -268715977, 'northgate', '2026-12-24 18:32:06.549237', 4, true);
INSERT INTO public.flyway_schema_history VALUES (3, '202612240901', 'create policy', 'SQL', 'V202612240901__create_policy.sql', -345137569, 'northgate', '2026-12-24 18:32:06.564737', 13, true);
INSERT INTO public.flyway_schema_history VALUES (4, '202612240902', 'add reversed to policy version', 'SQL', 'V202612240902__add_reversed_to_policy_version.sql', 839033674, 'northgate', '2026-12-24 18:32:06.586757', 8, true);
INSERT INTO public.flyway_schema_history VALUES (5, '202612241100', 'add review to quote', 'SQL', 'V202612241100__add_review_to_quote.sql', -1147865379, 'northgate', '2026-12-24 18:32:06.599154', 6, true);
INSERT INTO public.flyway_schema_history VALUES (6, '202612241606', 'add policy search index', 'SQL', 'V202612241606__add_policy_search_index.sql', 773169720, 'northgate', '2026-12-24 18:32:06.616423', 15, true);
INSERT INTO public.flyway_schema_history VALUES (7, '202612250900', 'grant application permissions', 'SQL', 'V202612250900__grant_application_permissions.sql', -1865922491, 'northgate', '2026-12-24 18:32:06.636513', 6, true);
INSERT INTO public.idempotency_record VALUES ('01a2a953-6212-750e-99df-0a5834da08fb', 'agent-a', '32e2d82c-14a5-4216-9a8f-d7126eef7900', 'ISSUE_POLICY', 'ca169fc066353dea893b31805cf84384fe957c05f2f5c1b1b8504dbeec1c411d', '01a2a953-61f6-7c36-9668-d7912ab1ccae', '2026-12-24 18:32:23.798583+00');
INSERT INTO public.idempotency_record VALUES ('01a2a953-6266-74a3-9e22-9880d8f28367', 'agent-a', '09fe8339-9aac-4690-a48a-5d8db7329887', 'ENDORSE_POLICY', 'e3ccafae2f890e1b5f9017f3999f0195eb503f85673e4b2f780c25116a90f0c2', '01a2a953-61f6-7c36-9668-d7912ab1ccae', '2026-12-24 18:32:23.899673+00');
INSERT INTO public.policy VALUES ('01a2a953-61f6-7c36-9668-d7912ab1ccae', 'NC-000001', '01a2a953-611b-7c93-83b2-bcb7a57c4a7b', 'Before Layers Shop', 'RETAIL_SHOP', '2026-12-25', '2027-12-24', NULL, '2026-12-24 18:32:23.798583+00', 1);
INSERT INTO public.policy_version VALUES ('01a2a953-620f-7f77-8a34-2a6410523f1b', '01a2a953-61f6-7c36-9668-d7912ab1ccae', 1, 300000.00, 630.00, 500000.00, 150.00, 2.10, 1.10, false, false, '2026-12-25', false);
INSERT INTO public.policy_version VALUES ('01a2a953-6262-7874-9bd2-4309a1e7cb70', '01a2a953-61f6-7c36-9668-d7912ab1ccae', 2, 400000.00, 840.00, 500000.00, 150.00, 2.10, 1.10, false, false, '2027-01-24', false);
INSERT INTO public.premium_movement VALUES ('01a2a953-620d-70f3-b016-39e85868d577', '01a2a953-61f6-7c36-9668-d7912ab1ccae', 1, 'ISSUE', '2026-12-25', 630.00, 'Issued from quote 01a2a953-611b-7c93-83b2-bcb7a57c4a7b', 'agent-a', 'Agent A', '2026-12-24 18:32:23.798583+00');
INSERT INTO public.premium_movement VALUES ('01a2a953-6261-7ff9-9544-89a86fb38a05', '01a2a953-61f6-7c36-9668-d7912ab1ccae', 2, 'ENDORSEMENT', '2027-01-24', 192.74, 'New stock', 'agent-a', 'Agent A', '2026-12-24 18:32:23.899673+00');
INSERT INTO public.quote VALUES ('01a2a953-6184-7db4-b9e7-1168d890aaa6', 'Before Layers Bar', 'RESTAURANT', 600000.00, 2244.00, 500000.00, 150.00, 3.40, 1.10, true, false, '2026-12-25', '2027-01-23', 'agent-a', 'Agent A', '2026-12-24 18:32:23.685045+00', 0, NULL, NULL, 'PENDING', NULL, NULL, NULL, NULL);
INSERT INTO public.quote VALUES ('01a2a953-611b-7c93-83b2-bcb7a57c4a7b', 'Before Layers Shop', 'RETAIL_SHOP', 300000.00, 630.00, 500000.00, 150.00, 2.10, 1.10, false, false, '2026-12-25', '2027-01-23', 'agent-a', 'Agent A', '2026-12-24 18:32:23.579477+00', 1, '01a2a953-61f6-7c36-9668-d7912ab1ccae', 'NC-000001', 'NOT_REQUIRED', NULL, NULL, NULL, NULL);
INSERT INTO public.quote_review_reason VALUES ('01a2a953-61a1-7474-ae7b-7ddef6b164f7', '01a2a953-6184-7db4-b9e7-1168d890aaa6', 'HIGH_RISK_BUSINESS', 500000.00);
SELECT pg_catalog.setval('public.policy_number_seq', 1, true);
ALTER TABLE ONLY public.flyway_schema_history
    ADD CONSTRAINT flyway_schema_history_pk PRIMARY KEY (installed_rank);
ALTER TABLE ONLY public.idempotency_record
    ADD CONSTRAINT idempotency_record_agent_key_unique UNIQUE (agent_id, idempotency_key);
ALTER TABLE ONLY public.idempotency_record
    ADD CONSTRAINT idempotency_record_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.policy
    ADD CONSTRAINT policy_number_unique UNIQUE (number);
ALTER TABLE ONLY public.policy
    ADD CONSTRAINT policy_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.policy
    ADD CONSTRAINT policy_quote_id_unique UNIQUE (quote_id);
ALTER TABLE ONLY public.policy_version
    ADD CONSTRAINT policy_version_number_unique UNIQUE (policy_id, number);
ALTER TABLE ONLY public.policy_version
    ADD CONSTRAINT policy_version_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.premium_movement
    ADD CONSTRAINT premium_movement_number_unique UNIQUE (policy_id, number);
ALTER TABLE ONLY public.premium_movement
    ADD CONSTRAINT premium_movement_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.quote
    ADD CONSTRAINT quote_pk PRIMARY KEY (id);
ALTER TABLE ONLY public.quote
    ADD CONSTRAINT quote_policy_id_unique UNIQUE (policy_id);
ALTER TABLE ONLY public.quote_review_reason
    ADD CONSTRAINT quote_review_reason_once UNIQUE (quote_id, code);
ALTER TABLE ONLY public.quote_review_reason
    ADD CONSTRAINT quote_review_reason_pk PRIMARY KEY (id);
CREATE INDEX flyway_schema_history_s_idx ON public.flyway_schema_history USING btree (success);
CREATE INDEX policy_search_idx ON public.policy USING gin (business_name public.gin_trgm_ops, number public.gin_trgm_ops);
CREATE TRIGGER premium_movement_no_truncate BEFORE TRUNCATE ON public.premium_movement FOR EACH STATEMENT EXECUTE FUNCTION public.reject_premium_movement_change();
CREATE TRIGGER premium_movement_no_update_or_delete BEFORE DELETE OR UPDATE ON public.premium_movement FOR EACH ROW EXECUTE FUNCTION public.reject_premium_movement_change();
ALTER TABLE ONLY public.idempotency_record
    ADD CONSTRAINT idempotency_record_policy_fk FOREIGN KEY (policy_id) REFERENCES public.policy(id);
ALTER TABLE ONLY public.policy_version
    ADD CONSTRAINT policy_version_policy_fk FOREIGN KEY (policy_id) REFERENCES public.policy(id);
ALTER TABLE ONLY public.premium_movement
    ADD CONSTRAINT premium_movement_policy_fk FOREIGN KEY (policy_id) REFERENCES public.policy(id);
ALTER TABLE ONLY public.quote_review_reason
    ADD CONSTRAINT quote_review_reason_quote_fk FOREIGN KEY (quote_id) REFERENCES public.quote(id);
GRANT SELECT,INSERT ON TABLE public.idempotency_record TO northgate_app;
GRANT SELECT,INSERT ON TABLE public.policy TO northgate_app;
GRANT UPDATE(cancelled_from) ON TABLE public.policy TO northgate_app;
GRANT UPDATE(version) ON TABLE public.policy TO northgate_app;
GRANT USAGE ON SEQUENCE public.policy_number_seq TO northgate_app;
GRANT SELECT,INSERT ON TABLE public.policy_version TO northgate_app;
GRANT UPDATE(reversed) ON TABLE public.policy_version TO northgate_app;
GRANT SELECT,INSERT ON TABLE public.premium_movement TO northgate_app;
GRANT SELECT,INSERT ON TABLE public.quote TO northgate_app;
GRANT UPDATE(version) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(policy_id) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(policy_number) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(review_status) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(review_comment) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(reviewed_by_id) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(reviewed_by_name) ON TABLE public.quote TO northgate_app;
GRANT UPDATE(reviewed_at) ON TABLE public.quote TO northgate_app;
GRANT SELECT,INSERT ON TABLE public.quote_review_reason TO northgate_app;
