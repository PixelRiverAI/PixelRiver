/** One movement of a figure, straight from its settings. Pictures are counted
 * from 1 in hold, so '3:2,5:1' leaves the third one up for two more turns. */
export interface ClipTiming {
  frames: number
  /** Pictures a second. */
  speed: number
  loop: 'loop' | 'bounce' | 'once'
  hold: string
}

/** Which picture of the strip to draw, counted from 0, after this many seconds
 * of the movement. Bounce shows both ends once per round, once stays on the last. */
export function clipFrame(seconds: number, clip: ClipTiming): number {
  const count = Math.min(64, Math.max(1, Math.floor(clip.frames) || 1))
  // A clock that adds up thirds or tenths lands a hair below the full turn.
  const turns = Math.floor(seconds * clip.speed + 1e-6)
  if (count === 1 || !(turns > 0) || !Number.isFinite(turns)) return 0

  const stay = Array<number>(count).fill(1)
  // Parts nobody can read are skipped. The rest still counts.
  for (const [, picture, more] of (clip.hold || '').matchAll(/(?:^|,)\s*(\d{1,2})\s*:\s*(\d{1,2})\s*(?=,|$)/g))
    if (+picture >= 1 && +picture <= count) stay[+picture - 1] = 1 + +more

  const steps = clip.loop === 'bounce' ? 2 * count - 2 : count
  const picture = (step: number) => (step < count ? step : steps - step)
  let round = 0
  for (let step = 0; step < steps; step++) round += stay[picture(step)]
  if (clip.loop === 'once' && turns >= round) return count - 1
  let left = turns % round
  for (let step = 0; ; step++) {
    left -= stay[picture(step)]
    if (left < 0) return picture(step)
  }
}
