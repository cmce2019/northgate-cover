-- Flyway runs this before every migration, also when none is new. It prepares northgate_app, the user of the backend,
-- who gets only the permissions that the migrations give. Its password comes in a setting of the session, which only
-- the step of the migrations in compose.yaml gives. Without one, the user keeps the password that it has, or none.
do $$
begin
    if not exists (select from pg_roles where rolname = 'northgate_app') then
        create role northgate_app;
    end if;
    alter role northgate_app login nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
    if current_setting('northgate.app_password', true) <> '' then
        execute format('alter role northgate_app password %L', current_setting('northgate.app_password'));
    end if;
exception
    when others then
        -- Only the message: the rest of the error can quote the statement with the password.
        raise exception '%', sqlerrm;
end
$$;
