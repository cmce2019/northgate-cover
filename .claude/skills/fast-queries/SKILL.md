---
name: fast-queries
description: Keep database queries fast with many rows, and find what makes the API slow under load. Use when a list, search, filter, order or query port is added or changed, or when an answer is slow.
---
# Keep queries fast

With ten rows every query is fast. The database is the first thing that gets full, and then every request waits for one of its 10 connections, also those that do not use the slow query.

## When you add or change a query

1. Every order of a list has an index with the same columns, also the ID at the end. Create it with the skill `new-migration`.
2. Every filter has an index, unless it leaves out only a few rows.
3. Look at the plan with 100,000 rows. `seed.sql` creates them, in a temporary copy only:

   ```sql
   explain (analyze, buffers) <the query, with the SQL that Hibernate really sends>
   ```

   `Seq Scan` with `Sort` for one page of a list is wrong: it reads the whole table to show 20 rows. A `Seq Scan` for `count` of all the rows is expected.
4. One request uses a fixed number of queries. A query for each row of a page is a fault.

## When something is slow

1. `/load-test` measures this checkout: reads, saves, 100 users on one policy, and six times the users as an overload.
2. Compare it with the same command on the commit before. **Never compare numbers of two machines**, and do not run it next to `./verify.sh`: each one slows the other.
3. Change one thing, and measure again.

| What you see | Cause |
|---|---|
| Lists and quotes are slow, and opening a policy too | One slow query uses the whole database. Look at the plans of the lists |
| `503` with `HikariPool-1 - Connection is not available` | The connections are taken by slow queries. More connections do not help while the CPU of the database is full |
| `412` when many change one policy | Correct: only one change of a version can win |
| `401` | The login of the test did not work, or the token ended. The numbers say nothing |
| Any `500`, or a number that is not 0 below `stored data` | A fault in the code. Stop and report it |

A `503` in the overload is the protection of S13, not a fault. Report the numbers before and after, with the number of users and rows.
