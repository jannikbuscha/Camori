// Thin wrappers around Tauri APIs with graceful fallbacks so the UI can also
// run in a plain browser (useful for development and screenshots).

import type { Store } from '@tauri-apps/plugin-store';

export const isTauri: boolean =
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in (window as unknown as Record<string, unknown>);

// ---------------------------------------------------------------------------
// Persistent key/value storage
// ---------------------------------------------------------------------------

const STORE_FILE = 'camori.json';
let storePromise: Promise<Store> | null = null;

function tauriStore(): Promise<Store> {
  if (!storePromise) {
    storePromise = import('@tauri-apps/plugin-store').then(({ load }) =>
      load(STORE_FILE, { autoSave: 400, defaults: {} }),
    );
  }
  return storePromise;
}

const LS_PREFIX = 'camori:';

export async function loadValue<T>(key: string): Promise<T | undefined> {
  if (isTauri) {
    const store = await tauriStore();
    return (await store.get<T>(key)) ?? undefined;
  }
  const raw = localStorage.getItem(LS_PREFIX + key);
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export async function saveValue<T>(key: string, value: T): Promise<void> {
  if (isTauri) {
    const store = await tauriStore();
    await store.set(key, value);
    return;
  }
  try {
    localStorage.setItem(LS_PREFIX + key, JSON.stringify(value));
  } catch {
    /* quota exceeded – ignore, data is a cache */
  }
}

/** Debounced writer so frequent state changes don't hammer the disk. */
export function debouncedSaver<T>(key: string, delay = 300): (value: T) => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let latest: T;
  return (value: T) => {
    latest = value;
    clearTimeout(timer);
    timer = setTimeout(() => void saveValue(key, latest), delay);
  };
}

// ---------------------------------------------------------------------------
// Backend commands
// ---------------------------------------------------------------------------

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) {
    throw { code: 'internal', message: 'Nur in der Desktop-App verfügbar.' };
  }
  const { invoke: tauriInvoke } = await import('@tauri-apps/api/core');
  return tauriInvoke<T>(cmd, args);
}

// ---------------------------------------------------------------------------
// Window, links, clipboard, desktop integration
// ---------------------------------------------------------------------------

async function currentWindow() {
  const { getCurrentWindow } = await import('@tauri-apps/api/window');
  return getCurrentWindow();
}

export const windowControls = {
  async minimize() {
    if (isTauri) await (await currentWindow()).minimize();
  },
  async toggleMaximize() {
    if (isTauri) await (await currentWindow()).toggleMaximize();
  },
  async close() {
    if (isTauri) await (await currentWindow()).close();
  },
  async isMaximized(): Promise<boolean> {
    return isTauri ? (await currentWindow()).isMaximized() : false;
  },
  async focus() {
    if (!isTauri) {
      window.focus();
      return;
    }
    const w = await currentWindow();
    await w.unminimize();
    await w.show();
    await w.setFocus();
  },
  async onResized(cb: () => void): Promise<() => void> {
    if (!isTauri) return () => {};
    return (await currentWindow()).onResized(cb);
  },
};

export async function openUrl(url: string): Promise<void> {
  if (isTauri) {
    const { openUrl: open } = await import('@tauri-apps/plugin-opener');
    await open(url);
  } else {
    window.open(url, '_blank', 'noopener');
  }
}

export async function copyText(text: string): Promise<void> {
  if (isTauri) {
    const { writeText } = await import('@tauri-apps/plugin-clipboard-manager');
    await writeText(text);
  } else {
    await navigator.clipboard?.writeText(text);
  }
}

export async function setAutostart(enabled: boolean): Promise<void> {
  if (!isTauri) return;
  const mod = await import('@tauri-apps/plugin-autostart');
  const current = await mod.isEnabled();
  if (enabled && !current) await mod.enable();
  if (!enabled && current) await mod.disable();
}

/** Registers global shortcuts. Returns a cleanup function. */
export async function registerGlobalShortcuts(
  shortcuts: { accelerator: string; handler: () => void }[],
): Promise<() => Promise<void>> {
  if (!isTauri || shortcuts.length === 0) return async () => {};
  const gs = await import('@tauri-apps/plugin-global-shortcut');
  const registered: string[] = [];
  for (const { accelerator, handler } of shortcuts) {
    try {
      if (await gs.isRegistered(accelerator)) await gs.unregister(accelerator);
      await gs.register(accelerator, (event) => {
        if (event.state === 'Pressed') handler();
      });
      registered.push(accelerator);
    } catch (err) {
      console.warn(`Could not register global shortcut ${accelerator}`, err);
    }
  }
  return async () => {
    if (registered.length) await gs.unregister(registered).catch(() => {});
  };
}

export function isUrl(text: string | null | undefined): boolean {
  if (!text) return false;
  try {
    const u = new URL(text.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}
