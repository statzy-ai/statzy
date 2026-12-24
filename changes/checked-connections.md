---
section: Security
upgrade: false
---
ClickHouse, BigQuery, Snowflake and SQL Server connections check where their address leads each time one opens, as PostgreSQL and MySQL already did, so a name pointed at a cloud machine's metadata service after it was saved reaches nothing. Plugins get the same checked way to connect (contract 3.3, `network`).
