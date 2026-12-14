---
section: Install
upgrade: false
---
Two new settings for the platform's own PostgreSQL: `DATABASE_POOL_SIZE` sets how many connections each process keeps (default 10, as before), and `DATABASE_STATEMENT_TIMEOUT` makes PostgreSQL stop one of the platform's statements after that many seconds (unset: no limit). Every statement is timed in `/metrics` (`platform_db_statement_duration_seconds`, by kind), and one that takes half a second or more leaves a warning in the log with the start of its text, never its values.
