import { describe, expect, it } from 'vitest';
import { duckType } from '../src/connectors/files.js';
import { postgresType } from '../src/connectors/postgres.js';
import { kindOfType } from '../src/shared/template.js';
import { parseValueType } from '../src/shared/value-type.js';

describe('a value type', () => {
  it('reads the type of each value inside the wrappers, in any order, and counts the lists', () => {
    expect(parseValueType('Int64')).toEqual({ base: 'Int64', name: 'int64', lists: 0 });
    expect(parseValueType('LowCardinality(Nullable(String))')).toEqual({ base: 'String', name: 'string', lists: 0 });
    expect(parseValueType(' Nullable ( Array( Decimal(18, 2) ) ) ')).toEqual({ base: 'Decimal(18, 2)', name: 'decimal', lists: 1 });
    expect(parseValueType("Array(Array(DateTime64(3, 'UTC')))")).toEqual({ base: "DateTime64(3, 'UTC')", name: 'datetime64', lists: 2 });
    expect(parseValueType('(odd)').name).toBe('');
  });

  it('gives the same types to PostgreSQL, DuckDB and the column kinds', () => {
    expect(postgresType('Nullable(Array(Nullable(Int32)))')).toBe('bigint[]');
    expect(postgresType('Array(Array(Date))')).toBe('date[][]');
    expect(postgresType('Decimal(18, 2)')).toBe('numeric');
    expect(duckType('Nullable(Array(Nullable(Int32)))')).toBe('BIGINT[]');
    expect(duckType("DateTime64(3, 'UTC')")).toBe('TIMESTAMP');
    expect(duckType('Array(Array(String))')).toBe('VARCHAR[][]');
    expect(kindOfType('LowCardinality(Nullable(Decimal(18, 2)))')).toBe('number');
    expect(kindOfType('Array(Int64)')).toBeNull();
  });
});
