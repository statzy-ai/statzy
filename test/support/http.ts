/** A browser for server tests: the app's own requests, with its cookie, its host and its origin. */

import { PASSWORD } from '../helpers.js';

/** What a test needs of the app: Hono's request(). */
export interface RequestTarget {
  request(input: string, init?: RequestInit): Response | Promise<Response>;
}

export const ORIGIN = 'http://localhost';

export interface Answer {
  status: number;
  /** The body read as JSON, or undefined when it is not JSON. */
  json: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  text: string;
  headers: Headers;
  /** Where a redirect goes, or ''. */
  location: string;
  /** The body's content type, or ''. */
  type: string;
}

/** What a request may carry besides a JSON body. */
export interface RequestExtras {
  headers?: Record<string, string>;
  /** A form, sent as application/x-www-form-urlencoded. */
  form?: Record<string, string>;
  /** Bytes of the given type, as an upload sends them. */
  raw?: { bytes: Uint8Array; type: string };
  /** The Origin of a request that is not a GET, when it is not the app's. */
  origin?: string;
}

/**
 * Sends requests as the web app does: host localhost, the app's Origin on
 * anything but GET, JSON bodies, and the cookies the answers set, kept as a
 * browser keeps them (a cookie set to expire is dropped). `app` may be given
 * late (a function), as tests build it in beforeAll.
 */
export class TestClient {
  /** The cookies the answers have set, by name. */
  readonly cookies = new Map<string, string>();

  constructor(private readonly target: RequestTarget | (() => RequestTarget)) {}

  get app(): RequestTarget {
    return typeof this.target === 'function' ? this.target() : this.target;
  }

  /** The Cookie header the next request sends; set it to sign in as another client is. */
  get cookie(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  set cookie(header: string) {
    this.cookies.clear();
    for (const pair of header.split(/;\s*/)) {
      const [k, ...v] = pair.split('=');
      if (k) this.cookies.set(k, v.join('='));
    }
  }

  /** Signs in with the demo password and, when a team is named, works in it; a step that fails stops the test there. */
  async signIn(email: string, team?: string): Promise<this> {
    const login = await this.req('POST', '/api/auth/login', { email, password: PASSWORD });
    if (login.status !== 200) throw new Error(`${email} could not sign in: ${login.status} ${login.text}`);
    if (team) {
      const chosen = await this.req('POST', '/api/me/team', { team });
      if (chosen.status !== 200) throw new Error(`${email} could not work in ${team}: ${chosen.status} ${chosen.text}`);
    }
    return this;
  }

  async req(method: string, path: string, body?: unknown, extras: RequestExtras = {}): Promise<Answer> {
    const cookie = this.cookie;
    const type = body !== undefined ? 'application/json' : extras.form ? 'application/x-www-form-urlencoded' : extras.raw?.type;
    const res = await this.app.request(`${ORIGIN}${path}`, {
      method,
      headers: {
        host: 'localhost',
        ...(cookie ? { cookie } : {}),
        ...(method !== 'GET' ? { origin: extras.origin ?? ORIGIN } : {}),
        ...(type ? { 'content-type': type } : {}),
        ...extras.headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : extras.form ? { body: new URLSearchParams(extras.form).toString() } : extras.raw ? { body: extras.raw.bytes } : {}),
    });
    for (const set of res.headers.getSetCookie()) {
      const [pair] = set.split(';');
      const [k, ...v] = pair!.split('=');
      if (/max-age=0|expires=thu, 01 jan 1970/i.test(set)) this.cookies.delete(k!);
      else this.cookies.set(k!, v.join('='));
    }
    const text = await res.text();
    let json: Answer['json'];
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: res.status, json, text, headers: res.headers, location: res.headers.get('location') ?? '', type: res.headers.get('content-type') ?? '' };
  }
}
