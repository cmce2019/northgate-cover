-- Flyway runs this before every migration, also when none is new. It prepares northgate_app, the user of the backend,
-- who gets only the permissions that the migrations give. Its password comes in a setting of the session: the step of
-- the migrations (app/Migrations.java) gives its SCRAM verifier, never the password, and PostgreSQL stores it as it is.
-- So the log of an error, also of a stopped statement, cannot have the password. Without one, the user keeps the
-- password that it has, or none. The handler of errors does not protect the password and hides nothing: it only adds the
-- cause to the message of a refused permission.
do $$
declare
    password text := current_setting('northgate.app_password', true);
    -- Only a superuser may name NOSUPERUSER, also for a role without it, and the administrator of Azure is none.
    -- So the statement names only what the role has. A new role has none of the three.
    dangerous text;
    cause text;
begin
    if not exists (select from pg_roles where rolname = 'northgate_app') then
        create role northgate_app;
    end if;
    select case when rolsuper then ' nosuperuser' else '' end || case when rolreplication then ' noreplication' else '' end
        || case when rolbypassrls then ' nobypassrls' else '' end
        into dangerous from pg_roles where rolname = 'northgate_app';
    -- One statement, so that a test can stop exactly the one that sets the password.
    execute 'alter role northgate_app login nocreatedb nocreaterole' || dangerous
        || case when password <> '' then format(' password %L', password) else '' end;
exception when insufficient_privilege then
    -- The log of the step has no details, because one can quote a row. This one names only a role, an attribute or an
    -- option.
    get stacked diagnostics cause = pg_exception_detail;
    raise insufficient_privilege using message = sqlerrm || ': ' || cause;
end
$$;
