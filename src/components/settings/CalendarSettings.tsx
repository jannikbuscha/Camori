import { AlertCircle, ArrowLeft, CalendarCog, CheckCircle2, MoreHorizontal, RefreshCcw, XCircle } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { errorMessage } from '../../lib/backend';
import { EVENT_COLORS } from '../../lib/colors';
import { useT } from '../../lib/hooks';
import { isTauri } from '../../lib/platform';
import type { Account, Provider } from '../../lib/types';
import { reportError } from '../../state/actions';
import { useCalendar } from '../../state/calendar';
import { useUi, type AnchorRect } from '../../state/ui';
import { GoogleCalendarIcon, OutlookIcon, ProviderIcon } from '../icons';
import { Floating, rectOf } from '../ui/Floating';
import { MenuItem, MenuSeparator } from '../ui/Menu';
import { ConnectDialog } from './ConnectDialog';
import { OAuthCredentials } from './OAuthCredentials';

export function CalendarSettings({ accountId }: { accountId?: string }) {
  const t = useT();
  const accounts = useCalendar((s) => s.accounts);
  const connectDialog = useUi((s) => s.connectDialog);
  const setConnectDialog = useUi((s) => s.setConnectDialog);
  const account = accounts.find((a) => a.id === accountId);

  if (account) return <AccountCalendars account={account} />;

  const providers: { id: Provider; label: string; icon: React.ReactNode }[] = [
    { id: 'google', label: t('googleCalendar'), icon: <GoogleCalendarIcon size={20} /> },
    { id: 'outlook', label: t('outlookCalendar'), icon: <OutlookIcon size={20} /> },
  ];

  return (
    <div className="settings-page">
      <h2 className="settings-h2">{t('connectTitle')}</h2>
      <p className="settings-desc">{t('connectDesc')}</p>
      <div className="provider-grid">
        {providers.map((p) => (
          <button key={p.id} type="button" className="provider-card" onClick={() => setConnectDialog(p.id)}>
            {p.icon}
            <span>{p.label}</span>
          </button>
        ))}
      </div>
      {!isTauri && <p className="settings-note muted">{t('desktopOnly')}</p>}

      <div className="settings-divider" />
      <h2 className="settings-h2">{t('manageIntegrations')}</h2>
      {accounts.length === 0 && <p className="muted">{t('noAccounts')}</p>}
      <div className="account-list">
        {accounts.map((a) => (
          <AccountRow key={a.id} account={a} />
        ))}
      </div>

      <div className="settings-divider" />
      <h2 className="settings-h2">{t('credentialsTitle')}</h2>
      <p className="settings-desc">{t('credentialsDesc')}</p>
      <OAuthCredentials />
      {connectDialog && <ConnectDialog provider={connectDialog} onClose={() => setConnectDialog(null)} />}
    </div>
  );
}

function AccountRow({ account }: { account: Account }) {
  const t = useT();
  const error = useCalendar((s) => s.accountErrors[account.id]);
  const { reconnect, disconnect } = useCalendar(useShallow((s) => ({ reconnect: s.reconnect, disconnect: s.disconnect })));
  const ui = useUi.getState();
  const btn = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<AnchorRect | null>(null);
  const [busy, setBusy] = useState(false);

  const doReconnect = async () => {
    setBusy(true);
    try {
      const a = await reconnect(account.id);
      ui.toast(t('accountConnected', { email: a.email }), { tone: 'success' });
    } catch (err) {
      reportError(err);
    } finally {
      setBusy(false);
    }
  };

  const doDisconnect = async () => {
    const ok = await ui.confirm(t('disconnectConfirm', { email: account.email }), t('disconnect'), true);
    if (!ok) return;
    try {
      await disconnect(account.id);
      ui.toast(t('accountDisconnected'));
    } catch (err) {
      reportError(err);
    }
  };

  return (
    <div className="account-row">
      <ProviderIcon source={account.provider} size={22} />
      <div className="account-info">
        <strong>{account.provider === 'google' ? t('googleCalendar') : t('outlookCalendar')}</strong>
        <span>{account.email}</span>
      </div>
      {error ? (
        <span className="account-status error" title={errorMessage(error, t)}>
          {error.code === 'auth_expired' ? <XCircle size={15} /> : <AlertCircle size={15} />}
          {error.code === 'auth_expired' ? t('reconnect') : t('connectionError')}
        </span>
      ) : (
        <span className="account-status ok">
          <CheckCircle2 size={15} /> {t('connected')}
        </span>
      )}
      <button
        ref={btn}
        type="button"
        className="icon-btn"
        aria-label="…"
        aria-expanded={!!menu}
        disabled={busy}
        onClick={() => setMenu(menu ? null : rectOf(btn.current!))}
      >
        <MoreHorizontal size={17} />
      </button>
      {menu && (
        <Floating anchor={menu} placement="bottom-end" onClose={() => setMenu(null)} ignore={btn} className="menu" role="menu">
          <MenuItem
            icon={<CalendarCog size={15} />}
            onClick={() => {
              setMenu(null);
              ui.openSettings('calendar', account.id);
            }}
          >
            {t('calendarSettings')}
          </MenuItem>
          <MenuItem
            icon={<RefreshCcw size={15} />}
            onClick={() => {
              setMenu(null);
              void doReconnect();
            }}
          >
            {t('reconnect')}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            icon={<XCircle size={15} />}
            danger
            onClick={() => {
              setMenu(null);
              void doDisconnect();
            }}
          >
            {t('disconnect')}
          </MenuItem>
        </Floating>
      )}
    </div>
  );
}

function AccountCalendars({ account }: { account: Account }) {
  const t = useT();
  const allCalendars = useCalendar((s) => s.calendars);
  const calendars = useMemo(() => allCalendars.filter((c) => c.accountId === account.id), [allCalendars, account.id]);
  const setPref = useCalendar((s) => s.setCalendarPref);
  const open = useUi((s) => s.openSettings);
  const [colorMenu, setColorMenu] = useState<{ key: string; anchor: AnchorRect } | null>(null);

  return (
    <div className="settings-page">
      <button type="button" className="back-link" onClick={() => open('calendar')}>
        <ArrowLeft size={15} /> {t('back')}
      </button>
      <h2 className="settings-h2 with-icon">
        <ProviderIcon source={account.provider} size={20} />
        {t('activeCalendarsOf', { email: account.email })}
      </h2>
      <p className="settings-desc">{t('activeCalendarsHint')}</p>
      <div className="calendar-list">
        {calendars.map((c) => (
          <div key={c.key} className="calendar-item">
            <button
              type="button"
              role="switch"
              aria-checked={c.active}
              className="toggle-row"
              onClick={() => setPref(c.key, { active: !c.active })}
            >
              <span className="toggle" aria-checked={c.active} />
            </button>
            <button
              type="button"
              className="swatch-btn"
              style={{ background: c.color }}
              title={t('calendarColor')}
              aria-label={t('calendarColor')}
              onClick={(e) => setColorMenu({ key: c.key, anchor: rectOf(e.currentTarget) })}
            />
            <span className="calendar-item-name">{c.name}</span>
            {c.primary && <span className="badge">{t('primaryBadge')}</span>}
            {c.readOnly && <span className="badge">{t('readOnlyBadge')}</span>}
          </div>
        ))}
      </div>
      {colorMenu && (
        <Floating anchor={colorMenu.anchor} onClose={() => setColorMenu(null)} className="menu">
          <div className="color-grid">
            {[calendars.find((c) => c.key === colorMenu.key)?.providerColor ?? '#888888', ...EVENT_COLORS].map((color, i) => (
              <button
                key={`${color}-${i}`}
                type="button"
                className="swatch"
                style={{ background: color }}
                aria-label={color}
                onClick={() => {
                  setPref(colorMenu.key, { color: i === 0 ? undefined : color });
                  setColorMenu(null);
                }}
              />
            ))}
          </div>
        </Floating>
      )}
    </div>
  );
}
