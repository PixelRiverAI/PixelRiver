export type Way = [number, number][]

/** Read a drawn way like '0,0;2,-1;4,0', in squares from where the thing starts.
 * Text that is broken, or longer than 24 points or 250 characters, is no way. */
export function readWay(text: string): Way {
  if (typeof text !== 'string' || text.length > 250) return []
  const points = text.split(';')
  if (points.length > 24) return []
  const way: Way = []
  for (const point of points) {
    const match = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(point)
    if (!match) return []
    way.push([+match[1], +match[2]])
  }
  return way
}

/** The place after this many squares of travel. Feed it speed times time, it
 * never runs out: there and back on an open way, round and round on a closed one. */
export function alongWay(points: Way, distance: number, closed = false): [number, number] {
  if (!points.length) return [0, 0]
  const legs = closed ? points.length : points.length - 1
  const leg = (i: number) => {
    const [x, y] = points[i], [toX, toY] = points[(i + 1) % points.length]
    return { x, y, dx: toX - x, dy: toY - y, length: Math.hypot(toX - x, toY - y) }
  }
  let total = 0
  for (let i = 0; i < legs; i++) total += leg(i).length
  if (!(total > 0) || !Number.isFinite(distance)) return [...points[0]]

  const round = closed ? total : total * 2
  let left = ((distance % round) + round) % round
  if (left > total) left = round - left
  for (let i = 0; i < legs; i++) {
    const { x, y, dx, dy, length } = leg(i)
    if (left < length) return [x + (dx * left) / length, y + (dy * left) / length]
    left -= length
  }
  return [...points[closed ? 0 : points.length - 1]]
}
