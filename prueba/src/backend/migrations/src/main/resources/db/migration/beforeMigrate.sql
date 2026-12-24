-- Flyway runs this before every migration, also when none is new. It prepares northgate_app, the user of the backend,
-- who gets only the permissions that the migrations give. Its password comes in a setting of the session: the step of
-- the migrations (app/Migrations.java) gives its SCRAM verifier, never the password, and PostgreSQL stores it as it is.
-- So the log of an error, also of a stopped statement, cannot have the password. Without one, the user keeps the
-- password that it has, or none. No handler of errors: it could not catch a terminated connection.
do $$
declare
    password text := current_setting('northgate.app_password', true);
begin
    if not exists (select from pg_roles where rolname = 'northgate_app') then
        create role northgate_app;
    end if;
    -- One statement, so that a test can stop exactly the one that sets the password.
    execute 'alter role northgate_app login nosuperuser nocreatedb nocreaterole noreplication nobypassrls'
        || case when password <> '' then format(' password %L', password) else '' end;
end
$$;
