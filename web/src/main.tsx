import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import './styles.css';
import { createRoot } from 'react-dom/client';
import type { FirstMe } from './App';
import { signedIn, startOptions } from './api/account';
import { BootLoading } from './brand';
import { askedLanguage, chooseLanguage, hasMessage, keptLanguage, loadLanguage, needTexts, setLanguage, t, wantTexts, type MessageKey, type TextPart } from './i18n';
import { preloadPage, sharedLinkAt } from './routes';
import { sizeSelects } from './selectWidth';
import { watchStrips } from './stripFades';
import { applyStoredTheme } from './theme';

/**
 * How the page starts. This file holds only what every page needs before it
 * draws (the theme, the language, the first requests); the page itself comes
 * in a file of its own, asked at once and in parallel with them: the app
 * (startApp.tsx), or, for a dashboard opened from a link, only that dashboard
 * (startShared.tsx), so whoever opens a link does not download the app.
 */

// The theme goes on the page before anything is drawn: a dark page never flashes white.
applyStoredTheme();
// Selects keep the width of their longest option, as the browser's own do.
sizeSelects();
watchStrips();

const root = createRoot(document.getElementById('root')!);
// The mark while who is signed in, the installation's options and the language's text are asked: never a blank page.
// No words yet: the language they would be in is not known.
root.render(<BootLoading label="" />);

/**
 * A dashboard opened from a link is the same for everyone, and an embedding site's page sends no session anyway:
 * nobody is asked for there, so it draws one request sooner, and a visitor's browser makes no failed request.
 */
const shared = sharedLinkAt(location.pathname) !== null;

// Who is signed in is asked at once, together with the installation's options: neither waits for the other.
let firstMe: Promise<FirstMe | null> = Promise.resolve(null);
// Each page is a file of its own: the one at this address starts loading now, while the rest is asked.
let draw: Promise<() => void>;
/** The parts of the texts that page shows, beyond those of every page. */
let parts: readonly TextPart[] = [];
if (shared) {
  // The dashboard is drawn at once: its texts come before the first paint too.
  wantTexts('view');
  draw = import('./startShared').then((m) => () => m.startShared(root));
} else {
  const me = signedIn().then(
    (person): FirstMe => ({ me: person }),
    (error: unknown): FirstMe => ({ error }),
  );
  firstMe = me;
  draw = import('./startApp').then((m) => () => m.startApp(root, me));
  parts = preloadPage(location.pathname);
}

/**
 * The language the person keeps with their account, else the installation's,
 * decides the default, so both are read before the first paint, and so is
 * the text of every page in that language. If it cannot be loaded, the page
 * starts in English.
 */
async function chooseFirstLanguage(installationLocale: string | null, accountLanguage: string | null) {
  // A page embedded in another site may be asked for a language (?lang=es), whatever this browser chose.
  const language = askedLanguage() ?? chooseLanguage(installationLocale, accountLanguage);
  try {
    await loadLanguage(language);
  } catch {
    await loadLanguage('en').catch(() => undefined);
    setLanguage('en');
    return;
  }
  setLanguage(language);
}

// The text of the language this page will most likely start in (the one asked for, or the one this browser kept from
// an earlier visit) starts loading now, while the installation's options and the account are asked. A first visit
// waits for the options: the installation's language comes before the browser's.
const likely = askedLanguage() ?? keptLanguage();
if (likely) loadLanguage(likely, parts).catch(() => undefined);

// The options only say the installation's language: a server slow to give them does not hold the page back for long,
// and a page asked for a language (?lang=) does not ask for them.
const options = askedLanguage()
  ? Promise.resolve(null)
  : Promise.race([startOptions().catch(() => null), new Promise<null>((done) => setTimeout(() => done(null), 5000))]);
const language = Promise.all([options, firstMe]).then(([o, first]) =>
  chooseFirstLanguage(o?.language ?? null, first && 'me' in first ? (first.me.user.language ?? null) : null),
);

// The texts of the page at this address, for whoever is signed in: whoever is not sees the sign-in page instead.
void Promise.all([language, firstMe]).then(([, first]) => (first && 'me' in first ? needTexts(...parts) : undefined)).catch(() => undefined);

void Promise.all([draw, language]).then(
  ([start]) => start(),
  // The page's file could not be loaded (offline, or a new version of the platform replaced it): a way to try again.
  () => void language.then(() => root.render(<BootFailed />)),
);

function BootFailed() {
  // No language's text could be loaded either (offline): English, written here.
  const say = (key: MessageKey, english: string) => (hasMessage(key) ? t(key) : english);
  return (
    <section className="page">
      <div className="empty" role="alert">
        <h2>{say('app.unreachable.title', 'Cannot reach the server')}</h2>
        <p className="muted">{say('app.unreachable.body', 'Check your connection and try again.')}</p>
        <p>
          <button type="button" className="btn btn-primary" onClick={() => location.reload()}>
            {say('common.retry', 'Try again')}
          </button>
        </p>
      </div>
    </section>
  );
}
