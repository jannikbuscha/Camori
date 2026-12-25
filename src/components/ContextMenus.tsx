import { Ban, ClipboardPaste, Copy, Link, Plus, Trash2, Video } from 'lucide-react';
import { useT } from '../lib/hooks';
import { EVENT_COLORS } from '../lib/colors';
import { copyText, openUrl } from '../lib/platform';
import { copyEvent, deleteEvent, pasteEvent, setEventColor, startCreate } from '../state/actions';
import { useUi, type ContextMenuState } from '../state/ui';
import { Floating, pointRect } from './ui/Floating';
import { MenuItem, MenuSeparator } from './ui/Menu';

export function ContextMenu({ menu }: { menu: ContextMenuState }) {
  const t = useT();
  const close = useUi((s) => s.closeContextMenu);
  const clipboard = useUi((s) => s.clipboard);
  const anchor = pointRect(menu.x, menu.y);

  if (menu.kind === 'slot') {
    return (
      <Floating anchor={anchor} placement="point" onClose={close} className="menu context-menu" role="menu">
        <MenuItem
          icon={<Plus size={15} />}
          onClick={() => {
            close();
            startCreate(menu.slot, menu.anchor);
          }}
        >
          {t('newEvent')}
        </MenuItem>
        {clipboard && (
          <MenuItem
            icon={<ClipboardPaste size={15} />}
            trailing={<span className="kbd">{t('kbdCtrl')} V</span>}
            onClick={() => {
              close();
              void pasteEvent(menu.slot);
            }}
          >
            {t('pasteEvent')}
          </MenuItem>
        )}
      </Floating>
    );
  }

  const ev = menu.event;
  const current = ev.color ?? null;
  return (
    <Floating anchor={anchor} placement="point" onClose={close} className="menu context-menu" role="menu">
      {!ev.readOnly && (
        <>
          <div className="color-grid" role="group" aria-label="Farbe">
            <button
              type="button"
              className={`swatch none${current === null ? ' active' : ''}`}
              title={t('noColor')}
              aria-label={t('noColor')}
              onClick={() => {
                setEventColor(ev, null);
                close();
              }}
            >
              <Ban size={13} />
            </button>
            {EVENT_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch${current?.toLowerCase() === c.toLowerCase() ? ' active' : ''}`}
                style={{ background: c }}
                aria-label={c}
                onClick={() => {
                  setEventColor(ev, c);
                  close();
                }}
              />
            ))}
          </div>
          <MenuSeparator />
        </>
      )}
      {ev.videoLink && (
        <>
          <MenuItem
            icon={<Video size={15} />}
            onClick={() => {
              close();
              void openUrl(ev.videoLink!);
            }}
          >
            {t('joinMeeting')}
          </MenuItem>
          <MenuItem
            icon={<Link size={15} />}
            onClick={() => {
              close();
              void copyText(ev.videoLink!).then(() => useUi.getState().toast(t('copied'), { duration: 2000 }));
            }}
          >
            {t('copyMeetingLink')}
          </MenuItem>
          <MenuSeparator />
        </>
      )}
      <MenuItem
        icon={<Copy size={15} />}
        trailing={<span className="kbd">{t('kbdCtrl')} C</span>}
        onClick={() => {
          close();
          void copyEvent(ev);
        }}
      >
        {t('copyEvent')}
      </MenuItem>
      {!ev.readOnly && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<Trash2 size={15} />}
            danger
            trailing={<span className="kbd">{t('kbdDelete')}</span>}
            onClick={() => {
              close();
              void deleteEvent(ev);
            }}
          >
            {t('deleteEvent')}
          </MenuItem>
        </>
      )}
    </Floating>
  );
}
