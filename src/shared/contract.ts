/**
 * The version of the contract between components and the platform: the
 * manifest's shape and what a component's code gets (window.platform and the
 * render context; docs/plugins.md), as major.minor. The frame says it as
 * platform.version and platform.minor; a plugin names the version it was
 * written for ("platform" in its manifest: 3, or "3.1" for a minor), and one
 * written for a newer contract than the server knows is neither loaded nor
 * installed. The minor rises with every addition older components do not
 * need (a manifest field, a member of the render context); the major, when
 * something older components relied on changes.
 *
 * 2: a manifest may add templates (dashboards with sample data) and guides.
 * 3: a manifest may add data files (files), which components read with
 *    ctx.file(name) when they draw; render may then return a promise.
 * 3.1: a component may say the figures it writes itself (figures), so that a
 *    page saying them again beside it is warned.
 * 3.2: a component's definition may carry its own words (messages, read by
 *    ctx.t before the frame's) and its shape while its data is on the way
 *    (skeleton); ctx.language says the viewer's language; platform.addStyle
 *    adds a plugin's style sheet.
 * 3.3: a connector's connect gets a third value, network: the lookup and the
 *    fetch that check where each of its connections goes.
 * 3.4: a component's definition may say charts: 'basic', when what the core
 *    components draw with is enough; an older frame loads the whole library.
 */
export const PLATFORM_CONTRACT = 3;
export const PLATFORM_CONTRACT_MINOR = 4;

export interface ContractVersion {
  major: number;
  minor: number;
}

/** How a manifest writes it: a whole number, or major.minor as text, since 3.10 as a number would read as 3.1. */
export const CONTRACT_TEXT = /^([1-9]\d{0,3})(?:\.(\d{1,4}))?$/;

/** A manifest's "platform": 3 or "3.1"; 1 when left out. Null when it is neither. */
export function contractOf(platform: unknown): ContractVersion | null {
  if (platform === undefined) return { major: 1, minor: 0 };
  if (typeof platform === 'number') return Number.isInteger(platform) && platform >= 1 ? { major: platform, minor: 0 } : null;
  const m = typeof platform === 'string' ? CONTRACT_TEXT.exec(platform) : null;
  return m ? { major: Number(m[1]), minor: Number(m[2] ?? 0) } : null;
}

/** 3, or 3.1. */
export function contractLabel(v: ContractVersion): string {
  return v.minor ? `${v.major}.${v.minor}` : String(v.major);
}

/** The contract this platform knows, as people read it. */
export const PLATFORM_CONTRACT_LABEL = contractLabel({ major: PLATFORM_CONTRACT, minor: PLATFORM_CONTRACT_MINOR });

/** Whether a plugin was written for a contract newer than this platform's. */
export function newerThanPlatform(v: ContractVersion): boolean {
  return v.major > PLATFORM_CONTRACT || (v.major === PLATFORM_CONTRACT && v.minor > PLATFORM_CONTRACT_MINOR);
}

/** What a plugin for a newer contract is told. */
export function newerContractProblem(v: ContractVersion): string {
  return `it was written for version ${contractLabel(v)} of the platform's contract, and this server knows up to ${PLATFORM_CONTRACT_LABEL}: update the platform`;
}
