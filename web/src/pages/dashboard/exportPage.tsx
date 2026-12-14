import { useEffect } from 'react';
import { Download, FileDown, FileImage, FileSpreadsheet, FileText, LoaderCircle, Mail } from 'lucide-react';
import { t } from '../../i18n';
import { dataFileName, toCsv } from '../../../../src/shared/csv';
import type { DownloadView } from './frame';
import { Icon } from '../../ui';
import { entries, Menu, type MenuEntry } from '../../menu';

/**
 * The printable width of a landscape sheet, in CSS pixels: Letter's, the narrower
 * of Letter and A4, less the print style sheet's 12 mm margins. Wide enough that a
 * dashboard keeps its desktop layout (blocks side by side from 900 px).
 */
const SHEET_WIDTH = 965;
/** The longest the frame is given to draw again at the sheet's width before printing anyway. */
const SETTLE_MS = 3000;

/** Resolves when every frame's height has stayed the same for two checks in a row (or after SETTLE_MS). */
function settled(frames: HTMLIFrameElement[]): Promise<void> {
  return new Promise((done) => {
    const started = Date.now();
    let last = '';
    let same = 0;
    const check = () => {
      const now = frames.map((f) => f.offsetHeight).join(',');
      same = now === last ? same + 1 : 0;
      last = now;
      if (same >= 2 || Date.now() - started > SETTLE_MS) done();
      else setTimeout(check, 120);
    };
    setTimeout(check, 120);
  });
}

/**
 * Prints the page: the browser saves it as a PDF, on landscape sheets. The
 * dashboard's frame is first given the sheet's width and its new height is
 * waited for: printed at the screen's width, the sheet narrows the page inside
 * the frame, which grows taller than the frame's box, and the rows past it were
 * lost. Controls are left out by the print style sheet. The server's PDF
 * (one block never cut in two) is better; this is for when it has no browser,
 * and for the browser's own Print shortcut (usePrintShortcut).
 */
export async function printPage() {
  const frames = Array.from(document.querySelectorAll<HTMLIFrameElement>('iframe.dash-frame'));
  const sheet = document.createElement('style');
  sheet.textContent = `@page { size: landscape; margin: 12mm; } .dash-frame.for-print { width: ${SHEET_WIDTH}px !important; max-width: none !important; }`;
  document.head.appendChild(sheet);
  for (const f of frames) f.classList.add('for-print');
  // Printed this way, the page needs no note saying how to print it whole (the print style sheet shows one otherwise).
  document.documentElement.classList.add('print-ready');
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    for (const f of frames) f.classList.remove('for-print');
    document.documentElement.classList.remove('print-ready');
    sheet.remove();
  };
  // Back to the screen's width once printing is over: afterprint, which every browser sends
  // (some only after print() has returned), or a minute later if it never comes.
  window.addEventListener('afterprint', restore, { once: true });
  setTimeout(restore, 60_000);
  if (frames.length) await settled(frames);
  window.print();
}

/**
 * What a component shows of a data source (a table with its search, sort and
 * columns), saved as CSV in this browser with the server's writer: the file
 * matches the screen.
 */
export function downloadShown(view: DownloadView, name: string, locale: string) {
  const text = toCsv(
    view.headers.map((h) => ({ name: h })),
    view.rows,
    locale,
  );
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  downloadDataUrl(url, exportName(name, 'csv'));
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Ctrl+P (Cmd+P) on a dashboard prints it as Download › PDF does without the server: at the sheet's width, once its
 * frames have drawn again, so no row is lost. The browser's menu cannot be waited for: the print style sheet
 * shows a note then.
 */
export function usePrintShortcut(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'p') return;
      e.preventDefault();
      void printPage();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);
}

export function downloadDataUrl(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** A file name from a dashboard's name and today's date where the person is: accents folded, kept short and safe. */
export function exportName(name: string, extension: string, now = new Date()) {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return dataFileName(extension, name, day);
}

/**
 * Downloads of a dashboard as it looks with its filters: the page as a PDF or
 * an image, and each data source as CSV.
 */
export function ExportMenu(props: {
  /** The page's data sources; truncated: the page read only the first rows, and so does the download. */
  sources: { id: string; label: string; truncated?: boolean | undefined }[];
  onCsv: (source: string) => void;
  /** Every row of a source the page read only part of, written as it arrives (the app's dashboard only). */
  onAll?: ((source: string) => void) | undefined;
  /** The page as a PDF made by the server; left out, the browser prints the page. */
  onPdf?: (() => void) | undefined;
  pdfBusy?: boolean | undefined;
  /** The page as an image; left out where the page cannot picture itself (a page made outside the platform). */
  onImage?: (() => void) | undefined;
  imageBusy: boolean;
  disabled?: boolean;
  /** Opens "Send it to me": the dashboard by email to the person, on a schedule (the app's published dashboard). */
  onSubscribe?: (() => void) | undefined;
}) {
  const busy = props.imageBusy || Boolean(props.pdfBusy);
  const items = (): MenuEntry[] =>
    entries([
      { id: 'page', heading: t('dash.export.page') },
      {
        id: 'pdf',
        label: props.pdfBusy ? t('dash.export.pdfBusy') : t('dash.export.pdf'),
        icon: FileText,
        disabled: props.pdfBusy,
        onSelect: () => {
          if (props.onPdf) props.onPdf();
          // After the menu closes, so it is not in the PDF.
          else setTimeout(() => void printPage(), 50);
        },
      },
      props.onImage && { id: 'image', label: props.imageBusy ? t('dash.export.imageBusy') : t('dash.export.image'), icon: FileImage, disabled: props.imageBusy, onSelect: props.onImage },
      { id: 'hint', note: t(props.onPdf ? 'dash.export.hintServer' : 'dash.export.hint') },
      props.onSubscribe && { id: 'subscribe', label: t('sendToMe.menu'), icon: Mail, onSelect: props.onSubscribe },
      ...(props.sources.length > 0
        ? [
            { id: 'sep-data', separator: true } as const,
            { id: 'data', heading: t('dash.download.title') },
            ...props.sources.map((s) => ({
              id: `csv-${s.id}`,
              label: s.label,
              icon: FileSpreadsheet,
              hint: s.truncated ? <span className="muted small">{t('dash.download.cut')}</span> : undefined,
              onSelect: () => props.onCsv(s.id),
            })),
            ...(props.onAll ? props.sources.filter((s) => s.truncated) : []).map((s) => ({
              id: `all-${s.id}`,
              label: t('dash.download.all', { name: s.label }),
              icon: FileDown,
              onSelect: () => props.onAll?.(s.id),
            })),
          ]
        : []),
    ]);
  return (
    <Menu
      className="btn btn-icon btn-ghost"
      title={t('dash.download')}
      label={<Icon icon={busy ? LoaderCircle : Download} className={busy ? 'spin' : undefined} />}
      panelClass="menu export-menu"
      align="end"
      disabled={props.disabled}
      items={items}
    />
  );
}
