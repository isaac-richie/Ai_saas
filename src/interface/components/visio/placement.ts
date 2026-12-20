/** Where Visio's box sits: bottom or top, right or left. */
export type Corner = "br" | "tr" | "bl" | "tl"
export type Box = { left: number; top: number; right: number; bottom: number }

const overlaps = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

/**
 * The corner that covers the fewest of the page's buttons and fields, and never the thing Visio is
 * pointing at. The box stays where it is unless another corner covers at least `margin` fewer, so it doesn't
 * hop about; otherwise the first in `order` wins.
 */
export function pickCorner(order: Corner[], boxes: Partial<Record<Corner, Box>>, controls: Box[], target: Box | null, current?: Corner, margin = 1): Corner {
  let best = order[0]
  let bestScore = Infinity
  const score = (corner: Corner) => {
    const box = boxes[corner]
    if (!box) return Infinity
    let covered = target && overlaps(box, target) ? 1000 : 0
    for (const control of controls) if (overlaps(box, control)) covered += 1
    return covered
  }
  for (const corner of order) {
    const covered = score(corner)
    if (covered < bestScore) { best = corner; bestScore = covered }
  }
  if (current && current !== best && order.includes(current) && score(current) - bestScore < margin) return current
  return best
}

const CONTROLS = "button, a[href], input, textarea, select, [role=button], [role=tab], [role=radio], [role=slider], [role=switch], [contenteditable=true]"

/** The page's own visible controls, leaving out Visio's. */
export function pageControls(viewport: { width: number; height: number }): Box[] {
  const boxes: Box[] = []
  for (const element of document.querySelectorAll<HTMLElement>(CONTROLS)) {
    if (element.closest("[data-visio]")) continue
    const rect = element.getBoundingClientRect()
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.right <= 0 || rect.top >= viewport.height || rect.left >= viewport.width) continue
    boxes.push({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom })
  }
  return boxes
}
