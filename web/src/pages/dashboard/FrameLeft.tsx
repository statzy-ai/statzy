import { t } from '../../i18n';
import { Notice } from '../../ui';

/** In the place of a frame that went to another address (useFrameHost's `left`): what it holds is not the platform's. */
export function FrameLeft({ again }: { again: () => void }) {
  return (
    <Notice tone="warn">
      {t('dash.frameLeft')}{' '}
      <button type="button" className="btn btn-ghost btn-small" onClick={again}>
        {t('dash.frameAgain')}
      </button>
    </Notice>
  );
}
