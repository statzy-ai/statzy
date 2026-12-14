import { StrictMode, Suspense, useEffect } from 'react';
import type { Root } from 'react-dom/client';
import { useLanguage } from './i18n';
import { SharedLink } from './pages/SharedView';
import { useAddress } from './router';
import { sharedLinkAt } from './routes';
import { useTheme } from './theme';
import { ConfirmHost, PageErrorBoundary, PageLoading } from './ui';

/**
 * A dashboard opened from a link as the window's first page: /s/<token>, or
 * /embed/<token> inside another site's page. It needs nothing of the app
 * around it (the tabs, the sidebar, the other pages, who is signed in), so
 * main.tsx loads this file instead of the app's, and whoever opens the link
 * downloads the dashboard and what draws it.
 */
export function startShared(root: Root) {
  root.render(
    <StrictMode>
      <PageErrorBoundary resetKey="shared">
        <SharedPage />
        <ConfirmHost />
      </PageErrorBoundary>
    </StrictMode>,
  );
}

function SharedPage() {
  const theme = useTheme();
  const { path, query } = useAddress();
  // A new language draws the page again.
  useLanguage();
  const link = sharedLinkAt(path);
  // The address moved to a page of the app: the app opens there.
  const moved = link === null;
  useEffect(() => {
    if (moved) location.reload();
  }, [moved]);
  if (!link) return <PageLoading />;
  return (
    <Suspense fallback={<PageLoading />}>
      <SharedLink link={link} query={query} theme={theme.resolved} />
    </Suspense>
  );
}
