import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { AnchorRect } from '../../state/ui';

export type Placement = 'bottom-start' | 'bottom-end' | 'side' | 'point';

interface FloatingProps {
  anchor: AnchorRect;
  placement?: Placement;
  onClose: () => void;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  offset?: number;
  /** Elements that should not count as "outside" (e.g. the trigger button). */
  ignore?: React.RefObject<HTMLElement | null>;
  role?: string;
  /** Close when the window is resized/blurred. */
  closeOnResize?: boolean;
  ariaLabel?: string;
}

// Stack of open floating layers; only the top-most reacts to outside clicks / Escape.
const stack: symbol[] = [];

export function isFloatingOpen(): boolean {
  return stack.length > 0;
}

const MARGIN = 8;

/**
 * Registers an overlay layer: closes on outside pointer-down and Escape, but
 * only while it is the top-most layer (so nested popovers/dialogs work).
 */
export function useLayer(
  ref: React.RefObject<HTMLElement | null>,
  onClose: () => void,
  opts: { ignore?: React.RefObject<HTMLElement | null>; closeOnResize?: boolean; outsideClick?: boolean } = {},
) {
  const { ignore, closeOnResize = false, outsideClick = true } = opts;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const id = Symbol('layer');
    stack.push(id);
    const isTop = () => stack[stack.length - 1] === id;
    const onPointerDown = (e: PointerEvent) => {
      if (!outsideClick || !isTop()) return;
      const target = e.target as Node;
      if (ref.current?.contains(target)) return;
      if (ignore?.current?.contains(target)) return;
      onCloseRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTop()) {
        e.stopPropagation();
        e.preventDefault();
        onCloseRef.current();
      }
    };
    const onResize = () => closeOnResize && isTop() && onCloseRef.current();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onResize);
    return () => {
      const i = stack.indexOf(id);
      if (i >= 0) stack.splice(i, 1);
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onResize);
    };
  }, [ref, ignore, closeOnResize, outsideClick]);
}

export function rectOf(el: Element): AnchorRect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

export function pointRect(x: number, y: number): AnchorRect {
  return { x, y, width: 0, height: 0 };
}

function computePosition(anchor: AnchorRect, w: number, h: number, placement: Placement, offset: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let x: number;
  let y: number;
  if (placement === 'side') {
    const rightX = anchor.x + anchor.width + offset;
    const leftX = anchor.x - w - offset;
    if (rightX + w <= vw - MARGIN) x = rightX;
    else if (leftX >= MARGIN) x = leftX;
    else x = (vw - w) / 2;
    y = anchor.y + anchor.height / 2 - h / 2;
    // Prefer aligning with the top of tall anchors.
    if (anchor.height > h) y = anchor.y;
  } else {
    x = placement === 'bottom-end' ? anchor.x + anchor.width - w : anchor.x;
    y = anchor.y + anchor.height + (placement === 'point' ? 2 : offset);
    if (y + h > vh - MARGIN) {
      const above = anchor.y - h - (placement === 'point' ? 2 : offset);
      y = above >= MARGIN ? above : vh - h - MARGIN;
    }
    if (placement === 'point' && x + w > vw - MARGIN) x = anchor.x - w;
  }
  x = Math.min(Math.max(MARGIN, x), Math.max(MARGIN, vw - w - MARGIN));
  y = Math.min(Math.max(MARGIN, y), Math.max(MARGIN, vh - h - MARGIN));
  return { x, y };
}

export function Floating({
  anchor,
  placement = 'bottom-start',
  onClose,
  className,
  style,
  children,
  offset = 6,
  ignore,
  role,
  closeOnResize = true,
  ariaLabel,
}: FloatingProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const { width, height } = el.getBoundingClientRect();
      setPos(computePosition(anchor, width, height, placement, offset));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor.x, anchor.y, anchor.width, anchor.height, placement, offset]); // eslint-disable-line react-hooks/exhaustive-deps

  useLayer(ref, onClose, { ignore, closeOnResize });

  return createPortal(
    <div
      ref={ref}
      role={role}
      aria-label={ariaLabel}
      className={`floating ${className ?? ''}`}
      style={{
        ...style,
        position: 'fixed',
        left: pos?.x ?? -9999,
        top: pos?.y ?? -9999,
        visibility: pos ? 'visible' : 'hidden',
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}
