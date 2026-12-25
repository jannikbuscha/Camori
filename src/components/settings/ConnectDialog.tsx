import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { backend, errorMessage, isBackendError } from '../../lib/backend';
import { useT } from '../../lib/hooks';
import { isTauri } from '../../lib/platform';
import type { Provider } from '../../lib/types';
import { useCalendar } from '../../state/calendar';
import { useUi } from '../../state/ui';
import { GoogleCalendarIcon, GoogleGIcon, MicrosoftIcon, OutlookIcon } from '../icons';
import { Modal } from '../ui/Modal';
import { OAuthCredentials } from './OAuthCredentials';

export function ConnectDialog({ provider, onClose }: { provider: Provider; onClose: () => void }) {
  const t = useT();
  const status = useCalendar((s) => s.providerStatus);
  const connect = useCalendar((s) => s.connect);
  const toast = useUi((s) => s.toast);
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isGoogle = provider === 'google';
  const label = isGoogle ? t('googleCalendar') : t('outlookCalendar');
  const configured = isGoogle ? status.googleConfigured : status.outlookConfigured;

  const start = async () => {
    setError(null);
    setWaiting(true);
    try {
      const account = await connect(provider);
      toast(t('accountConnected', { email: account.email }), { tone: 'success' });
      onClose();
    } catch (err) {
      if (!(isBackendError(err) && err.code === 'cancelled')) setError(errorMessage(err, t));
    } finally {
      setWaiting(false);
    }
  };

  const cancel = () => {
    if (waiting) void backend.cancelConnect().catch(() => {});
    onClose();
  };

  return (
    <Modal onClose={cancel} className="connect-dialog" ariaLabel={t('connectProvider', { provider: label })} closeLabel={t('close')}>
      <div className="connect-icon">{isGoogle ? <GoogleCalendarIcon size={40} /> : <OutlookIcon size={40} />}</div>
      <h2 className="connect-title">{t('connectProvider', { provider: label })}</h2>
      {!isTauri ? (
        <p className="connect-hint">{t('desktopOnly')}</p>
      ) : !configured ? (
        <>
          <p className="connect-hint">{t('credentialsConnectHint')}</p>
          <OAuthCredentials only={provider} />
        </>
      ) : (
        <>
          <p className="connect-hint">{waiting ? t('waitingForBrowser') : t('connectHint')}</p>
          {waiting ? (
            <div className="connect-actions">
              <Loader2 size={20} className="spin muted" />
              <button type="button" className="btn" onClick={cancel}>
                {t('cancel')}
              </button>
            </div>
          ) : (
            <button type="button" className="btn large signin-btn" onClick={() => void start()}>
              {isGoogle ? <GoogleGIcon size={16} /> : <MicrosoftIcon size={16} />}
              {isGoogle ? t('signInGoogle') : t('signInMicrosoft')}
            </button>
          )}
        </>
      )}
      {error && <p className="connect-error">{error}</p>}
    </Modal>
  );
}
