---
section: Fixes
upgrade: false
---
A database that never answered within the query's time says so ("did not answer within N s") instead of "not answering, try in 0 s". SQL Server queries may use join hints (`INNER MERGE JOIN`, `OPTION (MERGE JOIN)`), and what ClickHouse's `EXPLAIN` explains is held to the same reads as a query of its own. Excel cells written as CDATA (by some generators) are read instead of coming out empty. The datasets' list marks a dataset as reading an application only when its query does, not when a comment or a text mentions one. Creating an agent with a name taken, or deleting one still in use, says so instead of an unexpected error.
