// Transient UI state: navigation, overlays, selection, toasts and undo.

import { create } from 'zustand';
import { addDays, addMonths, isWeekend, todayKey, type DateKey } from '../lib/datetime';
import type { EditScope, EventInput } from '../lib/types';
import type { DisplayEvent } from './calendar';
import { useSettings, type ViewType } from './settings';

export interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EditorState {
  mode: 'create' | 'edit';
  event: DisplayEvent;
  anchor: AnchorRect | null;
  /** Focus/select the title input when opening. */
  selectTitle?: boolean;
}

/** A position in the calendar (used for "new event" and "paste"). */
export interface Slot {
  date: DateKey;
  /** Minutes since midnight in the display time zone, null for all-day slots. */
  minutes: number | null;
}

export type ContextMenuState =
  | { kind: 'event'; x: number; y: number; event: DisplayEvent }
  | { kind: 'slot'; x: number; y: number; slot: Slot; anchor: AnchorRect | null };

export interface Toast {
  id: number;
  message: string;
  tone: 'info' | 'error' | 'success';
  action?: { label: string; run: () => void };
  duration: number;
}

interface UndoEntry {
  id: number;
  run: () => Promise<void> | void;
  expires: number;
}

interface ScopePrompt {
  kind: 'edit' | 'delete';
  resolve: (scope: EditScope | null) => void;
}

interface ConfirmPrompt {
  message: string;
  confirmLabel: string;
  danger?: boolean;
  resolve: (ok: boolean) => void;
}

export interface ClipboardEvent extends EventInput {
  color?: string | null;
  durationMs: number;
  durationDays: number;
}

/** Sections of "Allgemein", each with its own entry in the settings sidebar. */
export type GeneralSection = 'format' | 'view' | 'appearance' | 'desktop' | 'editing';
export type SettingsPage = 'calendar' | GeneralSection;

interface UiState {
  view: ViewType;
  anchor: DateKey;
  customDays: number;
  viewportWidth: number;
  selectedKey: string | null;
  editor: EditorState | null;
  contextMenu: ContextMenuState | null;
  slotPreview: { date: DateKey; minutes: number | null } | null;
  settings: { page: SettingsPage; accountId?: string } | null;
  connectDialog: 'google' | 'outlook' | null;
  commandMenu: boolean;
  scopePrompt: ScopePrompt | null;
  confirmPrompt: ConfirmPrompt | null;
  toasts: Toast[];
  undoStack: UndoEntry[];
  clipboard: ClipboardEvent | null;
  lastSlot: Slot | null;
  scrollToNowTick: number;

  setView: (view: ViewType, customDays?: number) => void;
  setAnchor: (anchor: DateKey) => void;
  navigate: (dir: -1 | 1, step: { days?: number; months?: number }) => void;
  goToday: () => void;
  setViewportWidth: (w: number) => void;
  select: (key: string | null) => void;
  openEditor: (editor: EditorState) => void;
  updateDraft: (event: DisplayEvent) => void;
  closeEditor: () => void;
  openContextMenu: (menu: ContextMenuState) => void;
  closeContextMenu: () => void;
  setSlotPreview: (p: UiState['slotPreview']) => void;
  openSettings: (page?: SettingsPage, accountId?: string) => void;
  closeSettings: () => void;
  setConnectDialog: (p: UiState['connectDialog']) => void;
  setCommandMenu: (open: boolean) => void;
  askScope: (kind: 'edit' | 'delete') => Promise<EditScope | null>;
  resolveScope: (scope: EditScope | null) => void;
  confirm: (message: string, confirmLabel: string, danger?: boolean) => Promise<boolean>;
  resolveConfirm: (ok: boolean) => void;
  toast: (message: string, opts?: Partial<Omit<Toast, 'id' | 'message'>>) => number;
  dismissToast: (id: number) => void;
  pushUndo: (run: () => Promise<void> | void, seconds: number) => number;
  undoLast: () => Promise<boolean>;
  removeUndo: (id: number) => void;
  setClipboard: (c: ClipboardEvent | null) => void;
  setLastSlot: (s: Slot | null) => void;
  requestScrollToNow: () => void;
}

let toastSeq = 0;

export const useUi = create<UiState>((set, get) => ({
  view: 'week',
  anchor: todayKey(useSettings.getState().timeZone),
  customDays: 4,
  viewportWidth: 1200,
  selectedKey: null,
  editor: null,
  contextMenu: null,
  slotPreview: null,
  settings: null,
  connectDialog: null,
  commandMenu: false,
  scopePrompt: null,
  confirmPrompt: null,
  toasts: [],
  undoStack: [],
  clipboard: null,
  lastSlot: null,
  scrollToNowTick: 0,

  setView(view, customDays) {
    set({ view, ...(customDays ? { customDays } : {}), editor: null, contextMenu: null });
    if (customDays) useSettings.getState().update({ customDays });
  },
  setAnchor(anchor) {
    set({ anchor });
  },
  navigate(dir, step) {
    const { anchor } = get();
    let next = anchor;
    if (step.months) next = addMonths(anchor, dir * step.months);
    else if (step.days) {
      const skipWeekends = !useSettings.getState().showWeekends && step.days < 7;
      let remaining = step.days;
      while (remaining > 0) {
        next = addDays(next, dir);
        if (!(skipWeekends && isWeekend(next))) remaining--;
      }
    }
    set({ anchor: next, editor: null, contextMenu: null, slotPreview: null });
  },
  goToday() {
    set({
      anchor: todayKey(useSettings.getState().timeZone),
      editor: null,
      contextMenu: null,
      scrollToNowTick: get().scrollToNowTick + 1,
    });
  },
  setViewportWidth(viewportWidth) {
    if (viewportWidth !== get().viewportWidth) set({ viewportWidth });
  },
  select(selectedKey) {
    set({ selectedKey });
  },
  openEditor(editor) {
    set({ editor, contextMenu: null, slotPreview: null, selectedKey: editor.mode === 'edit' ? editor.event.key : null });
  },
  updateDraft(event) {
    const editor = get().editor;
    if (editor) set({ editor: { ...editor, event } });
  },
  closeEditor() {
    set({ editor: null });
  },
  openContextMenu(contextMenu) {
    set({ contextMenu, editor: null });
  },
  closeContextMenu() {
    set({ contextMenu: null, slotPreview: null });
  },
  setSlotPreview(slotPreview) {
    set({ slotPreview });
  },
  openSettings(page = 'format', accountId) {
    set({ settings: { page, accountId }, editor: null, contextMenu: null, commandMenu: false });
  },
  closeSettings() {
    set({ settings: null, connectDialog: null });
  },
  setConnectDialog(connectDialog) {
    set({ connectDialog });
  },
  setCommandMenu(commandMenu) {
    set({ commandMenu });
  },
  askScope(kind) {
    return new Promise((resolve) => set({ scopePrompt: { kind, resolve } }));
  },
  resolveScope(scope) {
    get().scopePrompt?.resolve(scope);
    set({ scopePrompt: null });
  },
  confirm(message, confirmLabel, danger) {
    return new Promise((resolve) => set({ confirmPrompt: { message, confirmLabel, danger, resolve } }));
  },
  resolveConfirm(ok) {
    get().confirmPrompt?.resolve(ok);
    set({ confirmPrompt: null });
  },
  toast(message, opts = {}) {
    const id = ++toastSeq;
    const toast: Toast = { id, message, tone: 'info', duration: 4000, ...opts };
    set({ toasts: [...get().toasts.slice(-3), toast] });
    if (toast.duration > 0) setTimeout(() => get().dismissToast(id), toast.duration);
    return id;
  },
  dismissToast(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
  pushUndo(run, seconds) {
    const id = ++toastSeq;
    const entry = { id, run, expires: Date.now() + seconds * 1000 };
    set({ undoStack: [...get().undoStack.filter((u) => u.expires > Date.now()), entry] });
    setTimeout(() => get().removeUndo(id), seconds * 1000);
    return id;
  },
  async undoLast() {
    const stack = get().undoStack.filter((u) => u.expires > Date.now());
    const entry = stack.pop();
    set({ undoStack: stack });
    if (!entry) return false;
    await entry.run();
    return true;
  },
  removeUndo(id) {
    set({ undoStack: get().undoStack.filter((u) => u.id !== id) });
  },
  setClipboard(clipboard) {
    set({ clipboard });
  },
  setLastSlot(lastSlot) {
    set({ lastSlot });
  },
  requestScrollToNow() {
    set({ scrollToNowTick: get().scrollToNowTick + 1 });
  },
}));
