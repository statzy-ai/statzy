import { localhostAllowedHostnames, localhostAllowedOrigins, validateHostHeader, validateOriginHeader } from '@modelcontextprotocol/server';
import type { Context, MiddlewareHandler } from 'hono';

/**
 * Protection from DNS rebinding: a page of another site that points a name of its own at this machine sends that
 * name as the Host. Only the names given are answered, whatever the port. The comparison is the MCP library's; its
 * package for Hono holds these few lines for an earlier Hono only.
 */

/** Refused as the MCP endpoint answers its errors (JSON-RPC), which is the one that most clients reach this way. */
const refused = (c: Context, message: string) => c.json({ jsonrpc: '2.0', error: { code: -32000, message }, id: null }, 403);

/** Answers only requests for these host names; without them, only for this machine's own (localhost). */
export function onlyHosts(hosts: string[] = localhostAllowedHostnames()): MiddlewareHandler {
  return async (c, next) => {
    const checked = validateHostHeader(c.req.header('host'), hosts);
    return checked.ok ? next() : refused(c, checked.message);
  };
}

/** Answers only pages of these hosts. A request with no Origin passes: MCP clients that are not a browser send none. */
export function onlyOrigins(hosts: string[] = localhostAllowedOrigins()): MiddlewareHandler {
  return async (c, next) => {
    const checked = validateOriginHeader(c.req.header('origin'), hosts);
    return checked.ok ? next() : refused(c, checked.message);
  };
}
