# ADR-004: Direct calls in one transaction

**Accepted.** To issue, `policy` calls the `contract` of `quoting` inside its transaction.

**Why:** the quote and the policy are both stored, or none. Easy to follow and to test.

| Rejected | Why |
|---|---|
| Events between modules | Nothing consumes them, and the agent would see a policy before its quote is closed |
| Event sourcing | Tables of versions and movements already give the history |

**Cost:** `policy` depends on `quoting`.

**Reconsider when** another system needs policy changes: a transactional outbox.
