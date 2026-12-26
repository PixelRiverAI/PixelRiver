import type { API, Field, Frame, Hit } from './types.mts'
export const tau = 2 * Math.PI
export const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n))
export const num = (
  label: string,
  value: number,
  min: number,
  max: number,
  step: number,
  unit?: string,
): Field => ({ type: 'number', label, value, min, max, step, unit })
export const color = (label: string, value: string): Field => ({ type: 'color', label, value })
export function random(seed: number) {
  return () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}
export function tone(
  api: API,
  pitch: number,
  length = 0.2,
  delay = 0,
  type: OscillatorType = 'sine',
  bend = 0.95,
) {
  if (api.muted) return
  const a = api.audio(),
    m = api.master()
  if (!a || !m) return
  const g = a.createGain(),
    o = a.createOscillator(),
    t = a.currentTime + delay
  o.type = type
  o.frequency.setValueAtTime(pitch, t)
  o.frequency.exponentialRampToValueAtTime(pitch * bend, t + length)
  o.connect(g).connect(m)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(0.12, t + 0.009)
  g.gain.exponentialRampToValueAtTime(0.0001, t + length)
  o.start(t)
  o.stop(t + length + 0.02)
}
export type Brush = CanvasRenderingContext2D
export function oval(
  c: Brush,
  x: number,
  y: number,
  w: number,
  h: number,
  col: string | CanvasGradient,
  a = 0,
) {
  c.beginPath()
  c.ellipse(x, y, Math.abs(w), Math.abs(h), a, 0, tau)
  c.fillStyle = col
  c.fill()
}
export function halo(c: Brush, x: number, y: number, r: number, col: string, opacity = 0.28) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, col)
  g.addColorStop(1, col + '00')
  c.save()
  c.globalAlpha *= opacity
  oval(c, x, y, r, r, g)
  c.restore()
}
export function poly(c: Brush, ps: number[][], col: string | CanvasGradient, width = 0) {
  c.beginPath()
  for (const p of ps) c.lineTo(p[0], p[1])
  if (width) {
    c.strokeStyle = col
    c.lineWidth = width
    c.stroke()
  } else {
    c.closePath()
    c.fillStyle = col
    c.fill()
  }
}
export function box(
  c: Brush,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  col: string | CanvasGradient,
) {
  c.fillStyle = col
  if (!c.roundRect) {
    c.fillRect(x, y, w, h)
    return
  }
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
export function label(
  c: Brush,
  str: string,
  x: number,
  y: number,
  size: number,
  col: string,
  weight = 650,
  align: CanvasTextAlign = 'center',
) {
  c.textAlign = align
  c.textBaseline = 'middle'
  c.font = weight + ' ' + size + 'px system-ui,sans-serif'
  c.fillStyle = col
  c.fillText(str, x, y)
}
export function hitAt(hits: Hit[], x: number, y: number) {
  return hits.filter((h) => h.x <= x && x <= h.x + h.w && h.y <= y && y <= h.y + h.h)
}
// Author in a 360-wide safe scene. Background artwork can bleed through its bounds.
export function stage(api: API, description: string, height = 560, top = 60, bottom = 68) {
  const canvas = document.createElement('canvas'),
    c = canvas.getContext('2d', { alpha: false })!
  canvas.setAttribute('aria-label', description)
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none'
  api.root.append(canvas)
  let left = 0,
    dy = 0,
    z = 1
  function resize(f: Frame) {
    const w = Math.max(1, f.width),
      h = Math.max(1, f.height),
      dpr = f.quality?.renderDpr ?? clamp(f.dpr || 1, 1, Math.min(2, Math.sqrt(1_050_000 / (w * h))))
    const a = f.top + top,
      b = f.bottom + bottom
    const available = w - (f.left ?? 0) - (f.right ?? 0)
    z = Math.max(0.1, Math.min(available / 360, (h - a - b) / height))
    left = (f.left ?? 0) + (available - 360 * z) / 2
    // Use the upper part of a tall screen while keeping the action thumb-reachable.
    dy = a + (h - a - b - height * z) * 0.34
    canvas.width = w * dpr
    canvas.height = h * dpr
    c.setTransform(dpr * z, 0, 0, dpr * z, dpr * left, dpr * dy)
    c.lineCap = 'round'
    c.lineJoin = 'round'
  }
  resize(api.frame)
  return {
    canvas,
    c,
    resize,
    get bounds() {
      return { x: -left / z, y: -dy / z, w: api.frame.width / z, h: api.frame.height / z }
    },
    point(x: number, y: number) {
      return { x: (x - left) / z, y: (y - dy) / z }
    },
    pointer(e: PointerEvent) {
      return this.point(e.clientX, e.clientY)
    },
    hit(id: string, x: number, y: number, w: number, h = w): Hit {
      return { id, x: left + z * (x - w / 2), y: dy + z * (y - h / 2), w: z * w, h: z * h }
    },
    dispose() {
      canvas.width = canvas.height = 1
    },
  }
}
