type Slot = { x: number; y: number; w: number; h: number };

export function fitsWidgetSlot(slot: Slot, neighbors: readonly Slot[]) {
  return [slot.x, slot.y, slot.w, slot.h].every(Number.isSafeInteger)
    && slot.x >= 0 && slot.y >= 0 && slot.w > 0 && slot.h > 0
    && slot.x + slot.w <= 12 && slot.y + slot.h <= 512
    && !neighbors.some((other) => slot.x < other.x + other.w && other.x < slot.x + slot.w
      && slot.y < other.y + other.h && other.y < slot.y + slot.h);
}

export function desktopWidgetPlacement(slot: Slot, neighbors: readonly Slot[]) {
  const width = Math.max(1, Math.min(12, Math.floor(slot.w) || 1));
  return fitsWidgetSlot(slot, neighbors)
    ? { gridColumn: `${slot.x + 1} / span ${width}`, gridRow: `${slot.y + 1} / span ${slot.h}` }
    : { gridColumn: `span ${width}` };
}
