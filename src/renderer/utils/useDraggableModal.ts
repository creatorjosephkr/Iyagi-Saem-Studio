import React, { useCallback, useEffect, useRef, useState } from 'react';

const INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, option, video, audio, [role="button"], [role="slider"], [contenteditable="true"], .no-modal-drag';

/**
 * Enables dragging any modal dialog by clicking and dragging on empty/non-interactive areas.
 */
export function useDraggableModal(isOpen = true) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const justDraggedRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!isOpen) {
      cleanupRef.current?.();
      setOffset({ x: 0, y: 0 });
      setIsDragging(false);
      justDraggedRef.current = false;
    }
  }, [isOpen]);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  const onPointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_SELECTOR)) return;

    cleanupRef.current?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const originX = offsetRef.current.x;
    const originY = offsetRef.current.y;
    let moved = false;

    const finishDrag = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('blur', finishDrag);
      cleanupRef.current = null;
      if (moved) {
        setIsDragging(false);
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = moveEvent.clientY - startY;
      if (!moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
      if (!moved) {
        moved = true;
        setIsDragging(true);
      }
      setOffset({ x: originX + dx, y: originY + dy });
    };

    cleanupRef.current = finishDrag;
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('blur', finishDrag);
  }, []);

  const handleBackdropClick = useCallback((onClose: () => void) => {
    return () => {
      if (justDraggedRef.current) return;
      onClose();
    };
  }, []);

  return {
    dragProps: {
      onPointerDown,
      style: {
        transform: `translate3d(${offset.x}px, ${offset.y}px, 0)`,
      } as React.CSSProperties,
    },
    isDragging,
    handleBackdropClick,
  };
}
