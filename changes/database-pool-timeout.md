---
section: Install
upgrade: false
---
Two new settings for the platform's own PostgreSQL: `DATABASE_POOL_SIZE` sets how many connections each process keeps (default 10, as before), and `DATABASE_STATEMENT_TIMEOUT` makes PostgreSQL stop one of the platform's statements after that many seconds (unset: no limit). Every statement is timed in `/metrics` (`platform_db_statement_duration_seconds`, by kind), and one that takes half a second or more leaves a warning in the log with the start of its text, never its values. The wait for a free connection is counted apart (`platform_db_pool_wait_seconds`, and `waited_ms` in that warning), and when no connection comes within 10 seconds the log says how many were open, idle and queued: all of them open and none idle means statements that did not end; fewer open means new connections that did not open.
