import { useId } from 'react';
import { t, type MessageKey } from './i18n';
import { Dialog, isApple } from './ui';

/**
 * The keyboard shortcuts the app answers to, and where: the list the search
 * (Ctrl+K) opens. "Mod" is Ctrl, or ⌘ on a Mac. A shortcut added to a page is
 * added here too.
 */
export const SHORTCUTS: { keys: string[]; what: MessageKey; where?: MessageKey }[] = [
  { keys: ['Mod', 'K'], what: 'keys.search' },
  { keys: ['Mod', 'B'], what: 'keys.menu' },
  { keys: ['Esc'], what: 'keys.close' },
  { keys: ['Mod', 'J'], what: 'keys.assistant', where: 'keys.onDashboard' },
  { keys: ['Mod', 'P'], what: 'keys.print', where: 'keys.onDashboard' },
  { keys: ['Mod', 'Z'], what: 'keys.undo', where: 'keys.editing' },
  { keys: ['Mod', 'Y'], what: 'keys.redo', where: 'keys.editing' },
  { keys: ['Mod', 'Enter'], what: 'keys.run', where: 'keys.inQuery' },
  { keys: ['Mod', 'Enter'], what: 'keys.send', where: 'keys.inComment' },
  { keys: ['Alt', 'Shift', '←', '→'], what: 'keys.moveTab', where: 'keys.onTab' },
  { keys: ['Delete'], what: 'keys.closeTab', where: 'keys.onTab' },
  { keys: ['Shift', 'F10'], what: 'keys.tabMenu', where: 'keys.onTab' },
];

/** A key as this computer writes it: ⌘, ⌥ and ⇧ on a Mac. */
export function keyName(key: string): string {
  const apple = isApple();
  if (key === 'Mod') return apple ? '⌘' : 'Ctrl';
  if (key === 'Alt') return apple ? '⌥' : 'Alt';
  if (key === 'Shift') return apple ? '⇧' : 'Shift';
  return key;
}

/** The list of shortcuts, in a dialog. */
export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const uid = useId();
  return (
    <Dialog onClose={onClose} labelledBy={`${uid}-title`} size="medium" className="shortcuts-dialog">
      <div className="modal-head">
        <h2 id={`${uid}-title`}>{t('keys.title')}</h2>
        <button type="button" className="btn" onClick={onClose}>
          {t('drill.close')}
        </button>
      </div>
      <div className="modal-body">
        <table className="shortcuts">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t('keys.col.keys')}</th>
              <th scope="col">{t('keys.col.what')}</th>
            </tr>
          </thead>
          <tbody>
            {SHORTCUTS.map((s) => (
              <tr key={`${s.what}`}>
                <td>
                  <span className="shortcut-keys">
                    {s.keys.map((k) => (
                      <kbd key={k} className="kbd">
                        {keyName(k)}
                      </kbd>
                    ))}
                  </span>
                </td>
                <td>
                  {t(s.what)}
                  {s.where && <span className="muted small"> · {t(s.where)}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Dialog>
  );
}
