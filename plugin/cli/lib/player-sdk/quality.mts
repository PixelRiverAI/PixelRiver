import type { RenderQuality } from './types.mts'

export interface DeviceHints {
  cores?: number
  memoryGiB?: number
}

// The coarse browser hints choose only a starting point. All players can
// move up or down based on actual foreground RAF delivery. Nothing persists.
function initialTier({ cores = 0, memoryGiB = 0 }: DeviceHints) {
  if ((cores > 0 && cores <= 2) || (memoryGiB > 0 && memoryGiB <= 2)) return 0
  if (cores >= 8 && memoryGiB >= 6) return 2
  return 1
}

const levels = [
  { tier: 'low', pixels: 360_000, peak: 1, effects: 0.4 },
  { tier: 'balanced', pixels: 700_000, peak: 1.5, effects: 0.7 },
  { tier: 'high', pixels: 1_050_000, peak: 2, effects: 1 },
] as const

export function adaptiveQuality(hints: DeviceHints = {}) {
  let level = initialTier(hints)
  let width = 1, height = 1, dpr = 1, hinted = false
  let last: number | undefined
  let frames = 0, elapsed = 0, missed = 0, settling = 0
  let slowWindows = 0, fastMs = 0, recoveryMs = 6000, probeMs = 0
  let pending = 0
  const current: { -readonly [Key in keyof RenderQuality]: RenderQuality[Key] } = {
    tier: levels[level].tier,
    effects: levels[level].effects,
    renderDpr: 1, fps: 0, frameMs: 0,
  }

  function apply() {
    const next = levels[level]
    current.tier = next.tier
    current.effects = next.effects
    current.renderDpr = Math.min(dpr, next.peak, Math.sqrt(next.pixels / (width * height)))
  }

  // Never combine samples across an interruption or reallocation. Keep
  // the learned tier and the recovery backoff when resuming the same game.
  function reset() {
    last = undefined
    frames = elapsed = missed = slowWindows = fastMs = pending = 0
    current.fps = current.frameMs = 0
    settling = 300
  }

  function resize(w: number, h: number, ratio: number, hint?: unknown) {
    let changed = w !== width || h !== height || ratio !== dpr
    if (!hinted && hint !== undefined) {
      const target = levels.findIndex(item => item.tier === hint)
      if (target >= 0) {
        hinted = true
        changed ||= level !== target
        level = target
      }
    }
    width = Math.max(1, w)
    height = Math.max(1, h)
    dpr = Number.isFinite(ratio) && ratio > 0 ? ratio : 1
    if (changed) reset()
    apply()
  }

  // Feed the unclamped requestAnimationFrame timestamp, never the game's
  // simulation step. No extra timer, GPU readback, allocation or RAF loop.
  function sample(timestamp: number, canResize = true): boolean {
    const delta = last === undefined ? 0 : timestamp - last
    last = timestamp
    if (!Number.isFinite(delta) || delta < 0 || delta > 500) {
      reset()
      return false
    }
    if (!delta) return false
    if (settling > 0) {
      settling -= delta
      return false
    }
    if (canResize && pending) return change()
    const probing = probeMs > 0
    probeMs = Math.max(0, probeMs - delta)
    elapsed += delta
    frames++
    if (delta > 22) missed++
    if (elapsed < 750 || frames < 3) return false
    const average = elapsed / frames
    current.frameMs = Math.round(average * 10) / 10
    current.fps = Math.round(1000 / average)
    // One long GC pause or shader compile should not blur the next scene.
    const pressured = missed >= 3 && (average > 20.8 || missed / frames >= 0.22)
    const healthy = average <= 17.8 && missed / frames <= 0.04
    slowWindows = pressured ? slowWindows + 1 : 0
    fastMs = healthy ? fastMs + elapsed : 0
    const severe = pressured && average >= 30 && missed / frames >= 0.4
    frames = elapsed = missed = 0
    // Keep only the latest recommendation during a gesture. Never apply a
    // backlog of resolution changes when the last finger lifts.
    pending = level > 0 && (severe || slowWindows >= 2) ? -1 :
      level < 2 && fastMs >= recoveryMs ? 1 : 0
    if (pending < 0 && probing) {
      recoveryMs = Math.min(30000, recoveryMs * 2)
      probeMs = 0
    }
    return canResize && pending !== 0 && change()
  }

  function change() {
    level += pending
    probeMs = pending > 0 ? 3500 : 0
    frames = elapsed = missed = slowWindows = fastMs = pending = 0
    settling = 300
    apply()
    return true
  }

  reset()
  return { quality: current, resize, sample, reset }
}
