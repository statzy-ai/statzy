import { useEffect, useState } from 'react';
import { admin } from '../api';
import { t } from '../i18n';

const OTHER = '__other__';

/**
 * Which Claude model: one the platform knows, chosen by its name, or any other the API has, written as Anthropic
 * writes it. The names the provider's key may use are suggested; the server looks the name up when it is saved.
 */
export function ClaudeModel({
  id,
  org,
  provider,
  known,
  value,
  onChange,
}: {
  id: string;
  org: string;
  /** The organization's provider whose key is asked for names; none while its key is still being written. */
  provider?: string | undefined;
  known: { id: string; label: string }[];
  value: string;
  onChange: (model: string) => void;
}) {
  const [chosen, setChosen] = useState(false);
  const other = chosen || known.length === 0 || (value !== '' && !known.some((m) => m.id === value));
  const [names, setNames] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    if (!other || !provider) return;
    let live = true;
    // Without the list (the API does not answer), the name is written without suggestions.
    admin.claudeModels(org, provider).then(
      (r) => live && setNames(r.models),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [other, org, provider]);

  return (
    <>
      <select
        id={id}
        value={other ? OTHER : value}
        onChange={(e) => {
          setChosen(e.target.value === OTHER);
          onChange(e.target.value === OTHER ? '' : e.target.value);
        }}
        required
      >
        {known.map((m) => (
          <option key={m.id} value={m.id}>
            {m.label}
          </option>
        ))}
        <option value={OTHER}>{t('ai.model.other')}</option>
      </select>
      {other && (
        <>
          <input
            className="set-input"
            aria-label={t('ai.model.otherName')}
            required
            spellCheck={false}
            autoComplete="off"
            placeholder="claude-…"
            list={`${id}-names`}
            value={value}
            onChange={(e) => {
              // Emptied to write another, it stays a field.
              setChosen(true);
              onChange(e.target.value);
            }}
          />
          <datalist id={`${id}-names`}>
            {names
              .filter((n) => !known.some((m) => m.id === n.id))
              .map((n) => (
                <option key={n.id} value={n.id}>
                  {n.label}
                </option>
              ))}
          </datalist>
        </>
      )}
    </>
  );
}
