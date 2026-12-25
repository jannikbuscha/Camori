import { CheckCircle2, ExternalLink, Eye, EyeOff, Loader2, XCircle } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { backend, errorMessage } from '../../lib/backend';
import { useT } from '../../lib/hooks';
import type { MessageKey } from '../../lib/i18n';
import { isTauri, openUrl } from '../../lib/platform';
import type { OAuthSettings, OAuthSettingsView, Provider } from '../../lib/types';
import { useCalendar } from '../../state/calendar';
import { useUi } from '../../state/ui';
import { GoogleCalendarIcon, OutlookIcon } from '../icons';

const EMPTY: OAuthSettings = { googleClientId: '', googleClientSecret: '', microsoftClientId: '', microsoftTenant: '' };

const ENV_NAMES: Record<keyof OAuthSettings, string> = {
  googleClientId: 'CAMORI_GOOGLE_CLIENT_ID',
  googleClientSecret: 'CAMORI_GOOGLE_CLIENT_SECRET',
  microsoftClientId: 'CAMORI_MS_CLIENT_ID',
  microsoftTenant: 'CAMORI_MS_TENANT',
};

interface FieldSpec {
  key: keyof OAuthSettings;
  label: MessageKey;
  /** Literal example value, or a message key via `placeholderKey`. */
  placeholder?: string;
  placeholderKey?: MessageKey;
  secret?: boolean;
}

interface ProviderSpec {
  id: Provider;
  label: MessageKey;
  icon: React.ReactNode;
  fields: FieldSpec[];
  help: MessageKey;
  link: { label: MessageKey; url: string };
}

const PROVIDERS: ProviderSpec[] = [
  {
    id: 'google',
    label: 'googleCalendar',
    icon: <GoogleCalendarIcon size={18} />,
    fields: [
      { key: 'googleClientId', label: 'clientId', placeholder: '….apps.googleusercontent.com' },
      { key: 'googleClientSecret', label: 'clientSecret', secret: true },
    ],
    help: 'googleCredentialsHelp',
    link: { label: 'openGoogleConsole', url: 'https://console.cloud.google.com/apis/credentials' },
  },
  {
    id: 'outlook',
    label: 'outlookCalendar',
    icon: <OutlookIcon size={18} />,
    fields: [
      { key: 'microsoftClientId', label: 'msClientId', placeholder: '00000000-0000-0000-0000-000000000000' },
      { key: 'microsoftTenant', label: 'msTenant', placeholderKey: 'msTenantPlaceholder' },
    ],
    help: 'msCredentialsHelp',
    link: { label: 'openEntra', url: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade' },
  },
];

// Keeps several mounted forms (settings page + connect dialog) in sync after a save.
const savedListeners = new Set<(view: OAuthSettingsView) => void>();

/**
 * Form for the OAuth client credentials (stored by the backend in `oauth.json`).
 * With `only`, just the fields of one provider are shown (used by the connect dialog).
 */
export function OAuthCredentials({ only, onSaved }: { only?: Provider; onSaved?: (view: OAuthSettingsView) => void }) {
  const t = useT();
  const formId = useId();
  const [view, setView] = useState<OAuthSettingsView | null>(null);
  const [values, setValues] = useState<OAuthSettings>(EMPTY);
  const [revealed, setRevealed] = useState<Partial<Record<keyof OAuthSettings, boolean>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isTauri) return;
    let alive = true;
    backend
      .getOAuthSettings()
      .then((v) => {
        if (!alive) return;
        setView(v);
        setValues(v.values);
      })
      .catch((err) => alive && setError(errorMessage(err, t)));
    const onSavedElsewhere = (v: OAuthSettingsView) => {
      setView(v);
      setValues(v.values);
    };
    savedListeners.add(onSavedElsewhere);
    return () => {
      alive = false;
      savedListeners.delete(onSavedElsewhere);
    };
  }, [t]);

  const providers = PROVIDERS.filter((p) => !only || p.id === only);
  const fieldKeys = providers.flatMap((p) => p.fields.map((f) => f.key));
  const dirty = !!view && fieldKeys.some((k) => values[k].trim() !== view.values[k]);

  const save = async () => {
    if (!view) return;
    setBusy(true);
    setError(null);
    try {
      // Fields of providers that are not shown keep their stored values.
      const next = { ...view.values };
      for (const key of fieldKeys) next[key] = values[key].trim();
      const saved = await backend.saveOAuthSettings(next);
      savedListeners.forEach((fn) => fn(saved));
      useCalendar.setState({ providerStatus: saved.status });
      useUi.getState().toast(t('credentialsSaved'), { tone: 'success' });
      onSaved?.(saved);
    } catch (err) {
      setError(errorMessage(err, t));
    } finally {
      setBusy(false);
    }
  };

  if (!isTauri) return <p className="settings-note muted">{t('desktopOnly')}</p>;

  return (
    <form
      className={`oauth-form${only ? ' single' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty && !busy) void save();
      }}
    >
      {providers.map((p) => {
        const configured = p.id === 'google' ? view?.status.googleConfigured : view?.status.outlookConfigured;
        return (
          <fieldset key={p.id} className="oauth-provider" disabled={!view || busy} aria-label={t(p.label)}>
            {!only && (
              <div className="oauth-provider-head">
                {p.icon}
                <span className="oauth-provider-name">{t(p.label)}</span>
                {view && (
                  <span className={`account-status ${configured ? 'ok' : 'muted'}`}>
                    {configured ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                    {configured ? t('credentialsConfigured') : t('credentialsMissing')}
                  </span>
                )}
              </div>
            )}
            {p.fields.map((f) => {
              const id = `${formId}-${f.key}`;
              const source = view?.sources[f.key];
              const show = !f.secret || revealed[f.key];
              const placeholder = f.placeholderKey ? t(f.placeholderKey) : f.placeholder;
              return (
                <div key={f.key} className="oauth-field">
                  <label htmlFor={id}>{t(f.label)}</label>
                  <div className="oauth-input">
                    <input
                      id={id}
                      className="field"
                      type={show ? 'text' : 'password'}
                      value={values[f.key]}
                      placeholder={placeholder}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}
                    />
                    {f.secret && (
                      <button
                        type="button"
                        className="icon-btn"
                        title={show ? t('hideSecret') : t('showSecret')}
                        aria-label={show ? t('hideSecret') : t('showSecret')}
                        onClick={() => setRevealed({ ...revealed, [f.key]: !show })}
                      >
                        {show ? <EyeOff size={15} /> : <Eye size={15} />}
                      </button>
                    )}
                  </div>
                  {source === 'env' && <p className="oauth-source">{t('sourceEnv', { name: ENV_NAMES[f.key] })}</p>}
                  {source === 'builtIn' && !values[f.key].trim() && <p className="oauth-source">{t('sourceBuiltIn')}</p>}
                </div>
              );
            })}
            <p className="oauth-help">
              {t(p.help)}{' '}
              <button type="button" className="link-btn" onClick={() => void openUrl(p.link.url)}>
                {t(p.link.label)}
                <ExternalLink size={12} />
              </button>
            </p>
          </fieldset>
        );
      })}
      {error && <p className="connect-error oauth-error">{error}</p>}
      <div className="oauth-actions">
        {view && !only && <span className="oauth-file muted">{t('credentialsFile', { file: view.file })}</span>}
        <button type="submit" className="btn primary" disabled={!dirty || busy}>
          {busy && <Loader2 size={14} className="spin" />}
          {t('save')}
        </button>
      </div>
    </form>
  );
}
