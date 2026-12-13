/**
 * The SQL dialects the platform checks: a connection's SQL is read, checked
 * and quoted as one of them. Placeholders are always {name:Type}; each
 * connector binds them its way. The one list the server's types derive from.
 */
export const SQL_DIALECTS = ['clickhouse', 'duckdb', 'postgres', 'mysql', 'tsql', 'bigquery', 'snowflake'] as const;

export type SqlDialect = (typeof SQL_DIALECTS)[number];
