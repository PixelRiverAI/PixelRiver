import type { Field, Hit } from './types.mts'

/**
 * Keep a pose per stable drawable ID. All offsets are CSS pixels, independent of DPR.
 * Example for one sprite drawn at its local origin:
 *   const p = new Placements()
 *   // objects: { id:'owl', fields:{ ...p.fields('owl') } }
 *   // apply: p.apply(id, changes); draw()
 *   const b = p.box('owl', 172, 280, 56, 72)
 *   c.save(); b.begin(c); drawOwl(c); c.restore()
 *   // pick: b.contains(x,y) ? [b.hit] : []
 *   // snapshot/restore: poses: p.snapshot(), p.restore(saved.poses)
 * Supply the stage's CSS-pixels-per-world-unit as zoom when using world coordinates.
 * Use the same transformed center and dimensions for simulation and collision tests.
 */
const defaults = { offsetX: 0, offsetY: 0, rotationDeg: 0, scalePct: 100 }
type Key = keyof typeof defaults
export type Pose = typeof defaults
const keys = Object.keys(defaults) as Key[]
const limits: Record<Key, [string, number, number, string]> = {
  offsetX: ['Horizontal', -200, 200, 'px'],
  offsetY: ['Vertical', -350, 350, 'px'],
  rotationDeg: ['Rotation', -180, 180, '°'],
  scalePct: ['Scale', 25, 250, '%'],
}

export class Placements {
  private data = new Map<string, Pose>()

  get(id: string): Readonly<Pose> {
    return this.data.get(id) ?? defaults
  }

  fields(id: string) {
    const fields: Record<string, Field> = {}
    const p = this.get(id)
    keys.forEach((key, i) => {
      const [label, min, max, unit] = limits[key]
      fields[key] = {
        type: 'number',
        label,
        value: p[key],
        min,
        max,
        step: 1,
        unit,
        priority: 61 + i,
      }
    })
    return fields
  }

  // Return the remaining game-specific properties for the existing setter.
  apply(id: string, changes: Record<string, unknown>) {
    const rest = { ...changes }
    const p = { ...this.get(id) }
    for (const key of keys) {
      const v = changes[key]
      const [, min, max] = limits[key]
      if (typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max) p[key] = v
      delete rest[key]
    }
    if (keys.every((k) => p[k] === defaults[k])) this.data.delete(id)
    else this.data.set(id, p)
    return rest
  }

  snapshot() {
    return structuredClone(Object.fromEntries(this.data))
  }
  restore(saved: unknown) {
    this.data.clear()
    if (saved && typeof saved === 'object')
      for (const [id, pose] of Object.entries(saved)) {
        if (pose && typeof pose === 'object') this.apply(id, pose)
      }
  }

  // Use on an object's dedicated element, never on the root or shared canvas.
  element(id: string, node: HTMLElement) {
    const p = this.get(id)
    node.style.transform =
      p === defaults
        ? ''
        : 'translate(' +
          p.offsetX +
          'px,' +
          p.offsetY +
          'px) rotate(' +
          p.rotationDeg +
          'deg) scale(' +
          p.scalePct / 100 +
          ')'
  }

  box(id: string, baseX: number, baseY: number, width: number, height: number, zoom = 1) {
    const p = this.get(id)
    const x = baseX + p.offsetX / zoom,
      y = baseY + p.offsetY / zoom
    const angle = (p.rotationDeg * Math.PI) / 180
    const scale = p.scalePct / 100
    const cos = Math.cos(angle),
      sin = Math.sin(angle)
    const w = (Math.abs(cos) * width + Math.abs(sin) * height) * scale
    const h = (Math.abs(cos) * height + Math.abs(sin) * width) * scale
    const hit: Hit = { id, x: x - w / 2, y: y - h / 2, w, h }
    function local(px: number, py: number) {
      const dx = px - x,
        dy = py - y
      return { x: (dx * cos + dy * sin) / scale, y: (dy * cos - dx * sin) / scale }
    }
    return {
      x,
      y,
      angle,
      scale,
      hit,
      local,
      contains(px: number, py: number) {
        const pt = local(px, py)
        return Math.abs(pt.x) <= width / 2 && Math.abs(pt.y) <= height / 2
      },
      begin(c: CanvasRenderingContext2D) {
        c.translate(x, y)
        c.rotate(angle)
        c.scale(scale, scale)
      },
    }
  }
}
