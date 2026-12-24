/**
 * The files a dashboard's frame may load, by address. The server's browser
 * (src/render.ts) answers only these, and the page (web/src/frameScripts.ts)
 * fetches only these for its frame: one list, so the two cannot drift apart.
 * src/http/static.ts serves them.
 */

/** Its scripts: the chart library (all of it, or what the core components use), the frame's own, and a plugin's, whose names may have dots (index.min.js, dist/v1.2/index.js), never a `..`. */
export const FRAME_SCRIPT = /^\/(static\/vendor\/echarts(\.basic)?\.min\.js|static\/frame\/frame\.js|plugins\/[a-z0-9][a-z0-9_-]*\/[\w-]+(\.[\w-]+)*(\/[\w-]+(\.[\w-]+)*)*\.m?js)$/;
/** Its stylesheet. */
export const FRAME_STYLE = /^\/static\/frame\/frame\.css$/;
/** A plugin's data file (a map's geography), by the plugin's name, which the match captures, and the file's. */
export const FRAME_DATA_FILE = /^\/plugin-files\/([a-z0-9][a-z0-9_-]*)\/[a-z][a-z0-9-]{1,40}$/;
/** Its fonts: the app's own, or the frame's. */
export const FRAME_FONT = /^\/(assets|static\/frame)\/[\w-]+\.woff2$/;
/** A file's version, as its address carries it. */
export const FRAME_VERSION = /^[\w-]{1,32}$/;

/** Whether a path is the frame's page or one of the files above. */
export function isFrameFile(path: string): boolean {
  return path === '/frame' || (!path.includes('..') && [FRAME_SCRIPT, FRAME_STYLE, FRAME_DATA_FILE, FRAME_FONT].some((p) => p.test(path)));
}
