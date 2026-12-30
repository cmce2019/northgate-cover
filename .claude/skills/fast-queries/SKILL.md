---
name: fast-queries
description: Keep database queries fast with many rows, and find what makes the API slow under load. Use when a list, search, filter, order or query port is added or changed, or when an answer is slow.
---
# Keep queries fast

One slow query slows all requests: they share 10 connections.

## A new or changed query

1. Each order has an index (skill `new-migration`) with the same columns, the ID last. Each filter too, unless it leaves out few rows.
2. Read the plan with 100,000 rows. `seed.sql` creates them, only in a temporary copy:

   ```sql
   explain (analyze, buffers) <the SQL that Hibernate really sends>
   ```

   `Seq Scan` with `Sort` for one page is wrong. For a `count` it is expected.
3. A request never runs one query for each row.

## Something is slow

`/load-test` measures this checkout. Compare with the commit before, same machine, never next to `./verify.sh`. Change one thing, then report both numbers.

- Everything slow: read the plans of the lists.
- `503` with `HikariPool-1 - Connection is not available`: slow queries hold the connections. In the overload it is correct (S13).
- `412`: correct.
- `401`: login failed or token ended. Ignore the numbers.
- `500`, or a number not 0 below `stored data`: a fault. Report it.
