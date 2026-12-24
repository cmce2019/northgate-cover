---
name: new-migration
description: Create a database migration that is safe for existing data. Use when an entity, table, column, index, constraint or permission changes.
argument-hint: <quoting|policy|app> <description>
---
# Create a migration

Read `.claude/rules/data-layer.md` first. The order is domain, entity, migration, in one commit.

1. Change the domain and the entity.
2. Create the file. It gets a version later than every one that exists:

   ```bash
   python3 -B .claude/skills/new-migration/new_migration.py policy add_channel
   ```

3. Write only the difference, in SQL. Name every constraint, use `not null` and `numeric(12,2)` for money.
4. Test it on an empty database: `/test` with the persistence test of the module. Hibernate compares tables, columns and types with the entities. Constraints, indexes, triggers and permissions need their own test.
5. Test it on a database with data: start the version before yours, create a quote and a policy, and apply your change with `/migrate`.

- **Never change, rename or delete a migration that is in `main`.** Correct it with a new one. Flyway stops the application if an old one changed.
- **A table with data:** a new `not null` column needs a default or an `update` first. A column with a new name is `rename column`, never a new column.
- **The old version of the API still runs during an update:** it must work with the new tables. Remove a column in a later release.
- A new table or column may need a permission for the user of the backend: see the data section of `prueba/especificacion/hld.md`.
