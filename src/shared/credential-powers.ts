/**
 * What a connection's database user may do besides reading its tables. The
 * platform refuses all of it in the queries it runs, but that is the second
 * line: the boundary is the user, so whoever set one up that can do more is
 * told (docs/connections.md).
 *
 * write: change or delete data, or create tables.
 * outside: read files of the server, or reach other servers from it.
 * admin: manage users, or the server itself.
 * system: read what others run on the server, or its users.
 */
export const CREDENTIAL_POWERS = ['write', 'outside', 'admin', 'system'] as const;
export type CredentialPower = (typeof CREDENTIAL_POWERS)[number];
