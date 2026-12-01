import { Download, Share } from 'lucide-react';
import { useEffect, useState } from 'react';
import { isStandalone } from '../../app/useLayoutMode';
import { useFeedback } from '../../app/feedback';
import { Button } from '../../components/ui/Button';
import styles from '../../app/pages/page.module.css';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

/** Sem isto o Chrome e o Edge não entregam o botão de instalar. */
function registerInstallWorker() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return Promise.resolve();
  return navigator.serviceWorker.register(`${import.meta.env.BASE_URL}notify-sw.js`).then(
    () => undefined,
    () => undefined,
  );
}

function waitForPrompt(ms: number) {
  if (deferredPrompt) return Promise.resolve(deferredPrompt);
  return new Promise<BeforeInstallPromptEvent | null>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      listeners.delete(done);
      resolve(deferredPrompt);
    };
    const timer = setTimeout(done, ms);
    listeners.add(done);
  });
}

// Capturado cedo (no carregamento do módulo), pois o navegador dispara o evento uma única vez.
if (typeof window !== 'undefined') {
  void registerInstallWorker();
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
  });
}

function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

export function InstallPanel() {
  const feedback = useFeedback();
  const [, rerender] = useState(0);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState(false);
  useEffect(() => {
    const l = () => rerender((n) => n + 1);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);

  const installed = isStandalone();
  const ios = isIos();

  const install = async () => {
    if (busy) return;
    setBusy(true);
    setManual(false);
    try {
      await registerInstallWorker();
      const event = deferredPrompt ?? (await waitForPrompt(2500));
      if (!event) {
        setManual(true);
        return;
      }
      await event.prompt();
      const { outcome } = await event.userChoice;
      deferredPrompt = null;
      rerender((n) => n + 1);
      if (outcome === 'accepted') feedback.success('Clareia adicionado à tela inicial.');
      else setManual(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className={styles.card} aria-labelledby="install-title">
      <h2 id="install-title">Usar como aplicativo</h2>
      {installed ? (
        <p>O Clareia está aberto como aplicativo instalado neste aparelho.</p>
      ) : (
        <>
          <p>Adicione o Clareia à tela inicial para abrir em tela cheia, como um aplicativo.</p>
          {ios ? (
            <p>
              No Safari, toque em <Share size={16} aria-label="Compartilhar" style={{ verticalAlign: '-2px' }} />{' '}
              <strong>Compartilhar</strong> e depois em <strong>Adicionar à Tela de Início</strong>.
            </p>
          ) : (
            <>
              <div>
                <Button variant="primary" icon={<Download size={18} />} disabled={busy} aria-busy={busy} onClick={() => void install()}>
                  Instalar aplicativo
                </Button>
              </div>
              {manual ? (
                <ul className={styles.bullets}>
                  <li>No computador, no Chrome ou no Edge: abra o menu do navegador e escolha Instalar Clareia.</li>
                  <li>No Android: no menu do Chrome, toque em Instalar aplicativo ou Adicionar à tela inicial.</li>
                </ul>
              ) : (
                <p>O botão abre a instalação do navegador.</p>
              )}
            </>
          )}
        </>
      )}
      <p>Os dados continuam na sua conta e aparecem também no app instalado.</p>
    </section>
  );
}
