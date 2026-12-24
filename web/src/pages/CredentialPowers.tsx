import { currentLanguage, t } from '../i18n';
import { Notice } from '../ui';
import type { CredentialPower } from '../../../src/shared/credential-powers';

/** What a database user may do besides reading, in words: "change or delete data and manage users". */
export const powersText = (powers: readonly CredentialPower[]): string =>
  new Intl.ListFormat(currentLanguage(), { type: 'conjunction' }).format(powers.map((p) => t(`team.conn.powers.${p}`)));

/** Said while a connection's database user can do more than read, wherever the connection is shown; nothing when it only reads, or its server does not tell. */
export function PowersNotice({ powers }: { powers: readonly CredentialPower[] | null | undefined }) {
  if (!powers?.length) return null;
  return (
    <Notice tone="warn" live={false}>
      <p>
        <strong>{t('team.conn.powers.title')}</strong>
      </p>
      <p>{t('team.conn.powers.body', { list: powersText(powers) })}</p>
    </Notice>
  );
}
