import { StrictMode } from 'react';
import type { Root } from 'react-dom/client';
import { App, type FirstMe } from './App';
import { forgetStoredWork } from './shell';
import { ConfirmHost, PageErrorBoundary } from './ui';

/**
 * The app: the workspace with its tabs and sidebar, and the pages without
 * them (signing in, an invitation). main.tsx loads this file for any address
 * but a dashboard opened from a link (startShared.tsx), once it has asked who
 * is signed in and loaded the language.
 */
export function startApp(root: Root, first: Promise<FirstMe>) {
  forgetStoredWork(false);
  root.render(
    <StrictMode>
      {/* Anything a page does not catch ends here, with a way out, instead of a blank window. */}
      <PageErrorBoundary resetKey="app">
        <App first={first} />
        <ConfirmHost />
      </PageErrorBoundary>
    </StrictMode>,
  );
}
