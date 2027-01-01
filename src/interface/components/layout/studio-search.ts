/** Match words independently so "video quick" and "quick video" both work. */
export function searchStudio<T extends { label: string; hint?: string; keywords: string }>(items: T[], query: string): T[] {
  const normalize = (text: string) => text.toLowerCase().replace(/[-&/]+/g, ' ').trim()
  const term = normalize(query)
  if (!term) return items
  const words = term.split(/\s+/)
  return items.flatMap(item => {
    const label = normalize(item.label)
    const text = normalize([label, item.hint, item.keywords].join(' '))
    if (!words.every(word => text.includes(word))) return []
    const rank = label === term ? 0 : label.startsWith(term) ? 1 : label.includes(term) ? 2 : 3
    return [{ item, rank }]
  }).sort((a, b) => a.rank - b.rank).map(result => result.item)
}

export function moveSelection(index: number, length: number, direction: 1 | -1) {
  return length ? (index + length + direction) % length : 0
}
