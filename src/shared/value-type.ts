/**
 * A type as ClickHouse writes it, and as the platform's {name:Type}
 * placeholders do: the type of each value inside the Nullable(…),
 * LowCardinality(…) and Array(…) around it, in any order. Read once here for
 * PostgreSQL's and DuckDB's placeholder types (src/connectors/postgres.ts,
 * files.ts), the ClickHouse connector's numbers, the placeholders' families
 * (src/params.ts), a plugin connector's item types and the column kinds of
 * src/shared/template.ts.
 *
 * The check of which placeholders could name a table
 * (src/connectors/clickhouse-params.ts) keeps its own reading on purpose: it
 * is a list of what is known to be safe, and reads fewer wrappers than this.
 */

export interface ValueType {
  /** The type of each value, trimmed: Int64, Decimal(18, 2), DateTime64(3, 'UTC'). */
  base: string;
  /** Its name alone, in lower case: int64, decimal, datetime64; empty when it does not start with one. */
  name: string;
  /** How many lists it is inside: 0 for one value, 1 for Array(…), 2 for Array(Array(…)). */
  lists: number;
}

const WRAPPER = /^(Nullable|LowCardinality|Array)\s*\(([^]*)\)$/i;

export function parseValueType(type: string): ValueType {
  let base = type.trim();
  let lists = 0;
  for (let m = WRAPPER.exec(base); m; m = WRAPPER.exec(base)) {
    if (m[1]!.toLowerCase() === 'array') lists++;
    base = m[2]!.trim();
  }
  return { base, name: (/^[A-Za-z][A-Za-z0-9]*/.exec(base)?.[0] ?? '').toLowerCase(), lists };
}
