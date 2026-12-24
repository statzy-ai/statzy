import { useRef } from 'react';
import { FileInput, FileUp, FolderUp, Upload } from 'lucide-react';
import { api, type PageSaved } from '../api';
import { t } from '../i18n';
import { readBytes } from '../lib/files';
import { ErrorText, Icon, Popover, useAction } from '../ui';
import { cleanPath, PAGE_LIMITS, pathSkip } from '../../../src/shared/page-files';

/**
 * Uploading a page made outside the platform: one HTML file, a zip, or a
 * folder. The browser leaves out the files the server would (hidden ones,
 * kinds a page cannot carry), measures and sends the rest; the server checks
 * every one again (its path, its kind, its size) and finds the page's first file.
 */

/** All of a page's files together, as the server takes them at most. */
export const PAGE_MAX_BYTES = PAGE_LIMITS.bytes;
const MAX_TEXT = `${PAGE_LIMITS.bytes / 1024 / 1024} MB`;

export function base64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let text = '';
  // In pieces: a call with millions of arguments overflows the stack.
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(text);
}

/**
 * What the server is sent for the picked files: a zip as it is, otherwise each file by its path, without the files the
 * server would leave out (left, with why: a hidden folder once, not each file in it).
 */
export async function pageUpload(picked: File[]): Promise<{ files?: { path: string; data: string }[]; zip?: string; left: PageSaved['skipped'] }> {
  const only = picked.length === 1 ? picked[0]! : null;
  if (only && /\.zip$/i.test(only.name)) {
    if (only.size > PAGE_MAX_BYTES) throw new Error(t('page.upload.tooLarge', { max: MAX_TEXT }));
    return { zip: base64(await readBytes(only)), left: [] };
  }
  const left: PageSaved['skipped'] = [];
  const hidden = new Set<string>();
  const seen = new Set<string>();
  const kept: { file: File; path: string }[] = [];
  for (const f of picked) {
    const raw = f.webkitRelativePath || f.name;
    const path = cleanPath(raw);
    const reason = path === null ? 'path' : (pathSkip(path) ?? (seen.has(path) ? 'duplicate' : f.size > PAGE_LIMITS.file ? 'too_large' : null));
    if (path !== null && reason === 'hidden') {
      // The hidden step of the path: a folder such as .git is one line, however many files it holds.
      const parts = path.split('/');
      const at = parts.findIndex((p) => p.startsWith('.') || p === '__MACOSX');
      const shown = at < parts.length - 1 ? `${parts.slice(0, at + 1).join('/')}/` : path;
      if (!hidden.has(shown)) left.push({ path: shown, reason });
      hidden.add(shown);
      continue;
    }
    if (reason) {
      left.push({ path: path ?? raw.slice(0, PAGE_LIMITS.path), reason });
      continue;
    }
    seen.add(path!);
    kept.push({ file: f, path: raw });
  }
  if (kept.length > PAGE_LIMITS.files) throw new Error(t('page.upload.tooMany', { max: PAGE_LIMITS.files, n: kept.length }));
  const total = kept.reduce((n, k) => n + k.file.size, 0);
  if (total > PAGE_MAX_BYTES) throw new Error(t('page.upload.tooLarge', { max: MAX_TEXT }));
  const files: { path: string; data: string }[] = [];
  for (const k of kept) files.push({ path: k.path, data: base64(await readBytes(k.file)) });
  return { files, left };
}

/**
 * A menu to upload a page: a file (.html or .zip) or a folder. With a name,
 * the files replace that page's in a new draft; without, they make a new
 * dashboard.
 */
export function PageUploadMenu(props: {
  name?: string | undefined;
  /** The draft the person sees: a newer one saved since stops the upload instead of being overwritten. */
  baseVersion?: number | undefined;
  label: string;
  className?: string;
  onUploaded: (saved: PageSaved) => void;
  /** Also offers a dashboard exported as files (a zip), which this hands over to be imported. */
  onBundle?: ((file: File) => void) | undefined;
}) {
  const file = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const bundle = useRef<HTMLInputElement>(null);
  const action = useAction();

  const upload = (picked: File[]) =>
    void action.run(async () => {
      const { left, ...body } = await pageUpload(picked);
      const saved = await api.uploadPage({
        ...body,
        ...(props.name ? { name: props.name } : {}),
        ...(props.baseVersion !== undefined ? { base_version: props.baseVersion } : {}),
      });
      // What was left out here is said with what the server left out.
      props.onUploaded(left.length ? { ...saved, skipped: [...left, ...saved.skipped] } : saved);
    });

  const picker = (multiple: boolean) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length && (multiple || picked.length === 1)) upload(picked);
  };

  return (
    <div className="page-upload">
      <input ref={file} type="file" hidden accept=".html,.htm,.zip,text/html,application/zip" onChange={picker(false)} />
      {/* Chromium, Firefox and Safari all pick a folder with this attribute (React has no name for it). */}
      <input ref={folder} type="file" hidden multiple {...{ webkitdirectory: '' }} onChange={picker(true)} />
      {props.onBundle && (
        <input
          ref={bundle}
          type="file"
          hidden
          accept=".zip,application/zip"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = '';
            if (picked) props.onBundle?.(picked);
          }}
        />
      )}
      <Popover
        className={props.className ?? 'btn'}
        label={
          <>
            <Icon icon={Upload} />
            <span className="btn-label">{action.busy ? t('page.upload.busy') : props.label}</span>
          </>
        }
        ariaLabel={null}
        disabled={action.busy}
      >
        {(close) => (
          <>
            {/* Beside a dashboard exported as files, the page's two ways say what they are. */}
            {props.onBundle && <p className="menu-label">{t('bundle.menuPage')}</p>}
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                close();
                file.current?.click();
              }}
            >
              <Icon icon={FileUp} />
              <span>{t('page.upload.file')}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                close();
                folder.current?.click();
              }}
            >
              <Icon icon={FolderUp} />
              <span>{t('page.upload.folder')}</span>
            </button>
            <p className="menu-note">{t('page.upload.hint')}</p>
            {props.onBundle && (
              <>
                <hr className="menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  className="menu-item"
                  onClick={() => {
                    close();
                    bundle.current?.click();
                  }}
                >
                  <Icon icon={FileInput} />
                  <span>{t('bundle.menu')}</span>
                </button>
                <p className="menu-note">{t('bundle.menuHint')}</p>
              </>
            )}
          </>
        )}
      </Popover>
      <ErrorText small>{action.error}</ErrorText>
    </div>
  );
}
