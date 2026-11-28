import { useEffect } from 'react';
import { platform } from '@/platform';
import { TranslationWindow } from '@/translation/TranslationWindow';
import { translationSession } from '@/translation/useTranslationSession';
import { HomeView } from '@/home/HomeView';
import { ReaderView } from '@/reader/ReaderView';
import { SettingsView } from '@/settings/SettingsView';
import { loadRecents } from '@/recents/store';
import { loadPreferences } from '@/settings/store';
import { openDocument } from './openDocument';
import { useAppStore } from './store';
import { TitleBar } from './TitleBar';
import { Toasts } from './Toasts';

export function App() {
  const route = useAppStore((state) => state.route);

  useEffect(() => {
    void loadPreferences();
    void loadRecents();
  }, []);

  useEffect(() => {
    // Home and Settings dismiss a transient window and hide a pinned stage;
    // returning to the reader restores the pinned stage with its content.
    translationSession.routeChanged(route);
  }, [route]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const params = new URLSearchParams(window.location.search);
    const sampleId = params.get('sample');
    if (sampleId) {
      void (async () => {
        try {
          const document_ = await platform.openSample(sampleId);
          await openDocument(document_);
        } catch (error) {
          console.warn('[xpdf] dev deep link failed', error);
        }
      })();
    }
    if (params.get('route') === 'settings') {
      const tab = params.get('tab');
      useAppStore.setState({
        route: 'settings',
        settingsTab:
          tab === 'ai' || tab === 'about' || tab === 'general' ? tab : 'general',
      });
    }
  }, []);

  return (
    <div className="flex h-full min-h-[640px] min-w-[1200px] flex-col bg-app">
      <TitleBar />
      <main className="flex min-h-0 flex-1 flex-col">
        {route === 'home' ? <HomeView /> : null}
        {route === 'reader' ? <ReaderView /> : null}
        {route === 'settings' ? <SettingsView /> : null}
      </main>
      <Toasts />
      <TranslationWindow />
    </div>
  );
}
