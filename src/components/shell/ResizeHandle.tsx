import React, { useCallback, useEffect, useRef, useState } from "react";

export interface ResizeHandleProps {
  orientation: "vertical" | "horizontal";
  onDelta: (px: number) => void;
  className?: string;
}

export const ResizeHandle: React.FC<ResizeHandleProps> = ({
  orientation,
  onDelta,
  className = "",
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const draggingRef = useRef(false);
  const lastPosRef = useRef(0);
  const onDeltaRef = useRef(onDelta);
  onDeltaRef.current = onDelta;

  const stopDrag = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setIsDragging(false);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  }, []);

  useEffect(() => {
    return () => {
      if (draggingRef.current) {
        document.body.style.userSelect = "";
        document.body.style.cursor = "";
      }
    };
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      draggingRef.current = true;
      setIsDragging(true);
      lastPosRef.current = orientation === "vertical" ? e.clientX : e.clientY;
      document.body.style.userSelect = "none";
      document.body.style.cursor = orientation === "vertical" ? "col-resize" : "row-resize";
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture is unsupported
      }
    },
    [orientation],
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      const currentPos = orientation === "vertical" ? e.clientX : e.clientY;
      const delta = currentPos - lastPosRef.current;
      if (delta !== 0) {
        lastPosRef.current = currentPos;
        onDeltaRef.current(delta);
      }
    },
    [orientation],
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore release errors
        }
      }
      stopDrag();
    },
    [stopDrag],
  );

  const isVertical = orientation === "vertical";

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={stopDrag}
      onLostPointerCapture={stopDrag}
      className={`group relative shrink-0 select-none z-20 ${
        isVertical ? "w-px h-full cursor-col-resize" : "h-px w-full cursor-row-resize"
      } ${className}`}
    >
      {/* Expanded invisible hit target so 1px hairlines remain effortless to grab */}
      <div
        className={`absolute ${
          isVertical ? "-inset-x-[3px] inset-y-0" : "-inset-y-[3px] inset-x-0"
        }`}
      />
      {/* Crisp hairline visual expanding to #3B82F6 on hover/drag */}
      <div
        className={`pointer-events-none absolute transition-colors duration-100 ${
          isVertical
            ? isDragging
              ? "inset-y-0 left-[-0.5px] w-[2px] bg-[var(--accent-cobalt)]"
              : "inset-y-0 left-0 w-px bg-[var(--border-hairline)] group-hover:left-[-0.5px] group-hover:w-[2px] group-hover:bg-[var(--accent-cobalt)]"
            : isDragging
              ? "inset-x-0 top-[-0.5px] h-[2px] bg-[var(--accent-cobalt)]"
              : "inset-x-0 top-0 h-px bg-[var(--border-hairline)] group-hover:top-[-0.5px] group-hover:h-[2px] group-hover:bg-[var(--accent-cobalt)]"
        }`}
      />
    </div>
  );
};
