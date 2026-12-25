import { Check } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../lib/hooks';
import { useSettings, type ViewType } from '../state/settings';
import { useUi, type AnchorRect } from '../state/ui';
import { Floating } from './ui/Floating';
import { Toggle } from './ui/Toggle';

const VIEWS: { view: ViewType; key: string; label: 'viewDay' | 'viewWeek' | 'viewMonth' | 'viewAgenda' | 'viewTwoWeeks' }[] = [
  { view: 'day', key: 'D', label: 'viewDay' },
  { view: 'week', key: 'W', label: 'viewWeek' },
  { view: 'month', key: 'M', label: 'viewMonth' },
  { view: 'agenda', key: 'A', label: 'viewAgenda' },
  { view: 'twoWeeks', key: 'X', label: 'viewTwoWeeks' },
];

export function ViewMenu({
  anchor,
  ignore,
  onClose,
}: {
  anchor: AnchorRect;
  ignore: React.RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const t = useT();
  const view = useUi((s) => s.view);
  const customDays = useUi((s) => s.customDays);
  const setView = useUi((s) => s.setView);
  const settings = useSettings();
  const [showCustom, setShowCustom] = useState(view === 'custom');

  const choose = (v: ViewType, days?: number) => {
    setView(v, days);
    onClose();
  };

  return (
    <Floating anchor={anchor} placement="bottom-end" onClose={onClose} ignore={ignore} className="menu view-menu" role="menu">
      {VIEWS.map((v) => (
        <button key={v.view} type="button" role="menuitem" className="menu-item" onClick={() => choose(v.view)}>
          <span className="menu-label">{t(v.label)}</span>
          {view === v.view && <Check size={15} className="menu-check accent" />}
          <span className="kbd">{v.key}</span>
        </button>
      ))}
      <button type="button" role="menuitem" className="menu-item" onClick={() => setShowCustom(!showCustom)}>
        <span className="menu-label">
          {t('viewCustom')}
          {view === 'custom' && <span className="muted"> · {t('customDays', { n: customDays })}</span>}
        </span>
        {view === 'custom' && <Check size={15} className="menu-check accent" />}
        <span className="kbd">Alt</span>
        <span className="kbd">1..9</span>
      </button>
      {showCustom && (
        <div className="custom-days">
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
            <button
              key={n}
              type="button"
              className={`day-chip${view === 'custom' && customDays === n ? ' active' : ''}`}
              onClick={() => choose('custom', n)}
              title={t('customDays', { n })}
            >
              {n}
            </button>
          ))}
        </div>
      )}
      <div className="menu-sep" />
      <div className="menu-toggles">
        <Toggle checked={settings.showWeekends} onChange={(v) => settings.update({ showWeekends: v })} label={t('showWeekends')} />
        <Toggle checked={settings.dimPast} onChange={(v) => settings.update({ dimPast: v })} label={t('dimPast')} />
        <Toggle
          checked={settings.showDeclined}
          onChange={(v) => settings.update({ showDeclined: v })}
          label={t('showDeclined')}
          info={t('showDeclinedInfo')}
        />
        <Toggle
          checked={settings.mergeDuplicates}
          onChange={(v) => settings.update({ mergeDuplicates: v })}
          label={t('mergeDuplicates')}
          info={t('mergeDuplicatesInfo')}
        />
      </div>
    </Floating>
  );
}
