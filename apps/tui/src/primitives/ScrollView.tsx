import React, { useLayoutEffect, useRef, useState } from "react";
import { Box as InkBox, Text as InkText, measureElement, useInput, type DOMElement } from "ink";

export interface ScrollViewProps {
  children: React.ReactNode;
  /** Height of the viewport, in terminal rows. */
  maxVisible?: number;
  active?: boolean;
  showScrollbar?: boolean;
  /** Start at the end and follow new content until the user scrolls up. */
  stickToEnd?: boolean;
}

export function ScrollView({
  children,
  maxVisible = 20,
  active = true,
  showScrollbar = true,
  stickToEnd = false,
}: ScrollViewProps) {
  // null means "pinned to the end".
  const [position, setPosition] = useState<number | null>(stickToEnd ? null : 0);
  const [contentRows, setContentRows] = useState(0);
  const contentRef = useRef<DOMElement>(null);
  const maxOffset = Math.max(0, contentRows - maxVisible);
  const offset = Math.min(position ?? maxOffset, maxOffset);

  // A child can span many rows, so scroll by measured height, not child count.
  useLayoutEffect(() => {
    if (contentRef.current) {
      setContentRows(measureElement(contentRef.current).height);
    }
  });

  const toPosition = (next: number) => {
    const clamped = Math.max(0, Math.min(next, maxOffset));
    return stickToEnd && clamped === maxOffset ? null : clamped;
  };
  const scrollBy = (rows: number) =>
    setPosition((p) => toPosition(Math.min(p ?? maxOffset, maxOffset) + rows));

  useInput(
    (input, key) => {
      if (!active) return;

      if (input === "j" || key.downArrow) {
        scrollBy(1);
      }
      if (input === "k" || key.upArrow) {
        scrollBy(-1);
      }
      if (input === "d" && key.ctrl) {
        scrollBy(Math.floor(maxVisible / 2));
      }
      if (input === "u" && key.ctrl) {
        scrollBy(-Math.floor(maxVisible / 2));
      }
      if (input === "g") {
        setPosition(toPosition(0));
      }
      if (input === "G") {
        setPosition(toPosition(maxOffset));
      }
    },
    { isActive: active },
  );

  return (
    <InkBox flexDirection="row">
      <InkBox
        flexDirection="column"
        flexGrow={1}
        height={maxOffset > 0 ? maxVisible : undefined}
        overflowY="hidden"
      >
        <InkBox ref={contentRef} flexDirection="column" flexShrink={0} marginTop={-offset}>
          {children}
        </InkBox>
      </InkBox>
      {showScrollbar && maxOffset > 0 && (
        <InkBox flexDirection="column" marginLeft={1} flexShrink={0}>
          {Array.from({ length: maxVisible }).map((_, i) => {
            const scrollbarPos = Math.round(
              (offset / maxOffset) * (maxVisible - 1),
            );
            const isThumb = i === scrollbarPos;
            return (
              <InkText key={i} color={isThumb ? "cyan" : "gray"}>
                {isThumb ? "\u2588" : "\u2502"}
              </InkText>
            );
          })}
        </InkBox>
      )}
    </InkBox>
  );
}
