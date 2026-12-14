import { useState } from 'react';
import { ApiError, dashboardBase, dataPaths, downloadFile, errorText, fetchFile, installationExtras, streamFile, type Dashboard } from '../../api';
import { t } from '../../i18n';
import { chooseDataFormat } from '../../ui';
import { downloadDataUrl, exportName, printPage } from './exportPage';
import { own } from './payload';
import type { ToFrameMessage } from '../../../../src/shared/frame-protocol';

/**
 * What a dashboard gives to take away, as it is on screen (version, filters, tab): a source's rows as CSV or a
 * format a plugin adds, every row as the server streams it, the page as a PDF, and the page as a picture.
 */
export function useDashboardExports(o: {
  name: string;
  doc: Dashboard['doc'] | undefined;
  activeTab: string | undefined;
  /** The data's parameters on screen, as the data was asked for. */
  dataParams: () => URLSearchParams;
  setError: (message: string) => void;
  /** Sends the frame a message: here, to draw a picture of the page. */
  tellFrame: (msg: ToFrameMessage) => void;
}) {
  const { name, doc } = o;
  const [printing, setPrinting] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);

  /**
   * The page as a PDF, drawn by the server as it is on screen (version, filters,
   * tab). A server without a browser to draw with says so, and the browser
   * prints the page instead; so too when it is busy, or the drawing took too long.
   */
  const pdf = async () => {
    if (printing) return;
    setPrinting(true);
    try {
      const params = o.dataParams();
      if (o.activeTab) params.set('tab', o.activeTab);
      await fetchFile(dataPaths(dashboardBase(name)).pdf(params), exportName(name, 'pdf'));
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'pdf.unavailable' || err.code === 'render.busy' || err.code === 'render.timeout')) await printPage();
      else o.setError(errorText(err, t('dash.export.pdf')));
    } finally {
      setPrinting(false);
    }
  };

  /** A source's rows: CSV, or a format a plugin adds (Excel), asked only when there is more than CSV. */
  const download = (source: string) => {
    if (!doc || !own(doc.data, source)) return;
    void (async () => {
      const format = await chooseDataFormat(installationExtras().formats, doc.data?.[source]?.label ?? source);
      if (!format) return;
      const params = o.dataParams();
      if (format.id !== 'csv') params.set('format', format.id);
      await downloadFile(dataPaths(dashboardBase(name)).csv(source, params), exportName(source, format.extension));
    })().catch((err: unknown) => o.setError(errorText(err)));
  };

  /** Every row of a source, written as the server reads it: the browser saves it as it comes. */
  const allRows = (source: string) => {
    if (!doc || !own(doc.data, source)) return;
    const params = o.dataParams();
    params.set('all', '1');
    streamFile(dataPaths(dashboardBase(name)).csv(source, params));
  };

  /** Asks the frame for a picture of the page; snapshotDone saves it. */
  const image = () => {
    setSnapshotting(true);
    o.tellFrame({ type: 'snapshot' });
  };

  /** The frame's picture of the page, or why it has none. */
  const snapshotDone = (url: string | null, reason?: string) => {
    setSnapshotting(false);
    if (url) downloadDataUrl(url, exportName(name, 'png'));
    else o.setError(reason || t('dash.export.imageFailed'));
  };

  return { printing, snapshotting, pdf, download, allRows, image, snapshotDone };
}
