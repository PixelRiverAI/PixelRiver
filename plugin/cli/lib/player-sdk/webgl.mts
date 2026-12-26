interface WebGLRenderer {
  domElement: HTMLCanvasElement
  getContext(): WebGLRenderingContext | WebGL2RenderingContext
  setDrawingBufferSize(width: number, height: number, pixelRatio: number): void
}
import type { Frame } from './types.mts'

// Size the 3D buffer independently of CSS, editor bounds and HUD text. Call
// resize(frame) on layout or quality changes. Legacy hosts without frame.quality
// may also call sample(dt) once per active tick before drawing.
export function adaptiveWebGL(renderer: WebGLRenderer, peakDpr = 1.5) {
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const software = !!info && /swiftshader|llvmpipe|software|warp/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
  let width = 0, height = 0, ratio = 0, ceiling = 0, floor = 0
  let slow = 0, fast = 0, locked = false

  function size(next: number) {
    const canvas = renderer.domElement
    if (ratio === next && canvas.width === Math.floor(width * next) && canvas.height === Math.floor(height * next)) return
    ratio = next
    // setPixelRatio followed by setSize reallocates the backing store twice.
    renderer.setDrawingBufferSize(width, height, ratio)
    canvas.style.width = width + 'px'
    canvas.style.height = height + 'px'
    slow = fast = 0
  }

  function resize(frame: Frame, fixedDpr?: number) {
    const quality = frame.quality
    // A mounted SDK has the unclamped RAF signal. Avoid two feedback loops
    // fighting over resolution and preserve the explicit fixed-DPR override.
    locked = fixedDpr !== undefined || !!quality
    const pixels = quality?.tier === 'low' ? 275_000 : quality?.tier === 'balanced' ? 480_000 : 680_000
    const budget = software ? Math.min(pixels,385_000) : pixels
    const max = Math.min(frame.dpr, fixedDpr ?? Math.min(peakDpr,quality?.renderDpr ?? Infinity,
      Math.sqrt(budget / (frame.width * frame.height))))
    const reset = !ratio || ceiling !== max || width !== frame.width || height !== frame.height
    width = frame.width
    height = frame.height
    ceiling = max
    floor = Math.min(0.82, ceiling)
    size(reset || locked ? ceiling : ratio)
  }

  function sample(dt: number) {
    if (locked || !ratio || dt <= 0) return
    // Ignore isolated missed vsyncs and react within a few hundred milliseconds
    // to sustained pressure. Wait several seconds before probing a higher tier.
    slow = dt > 0.024 ? slow + (dt > 0.043 ? 2 : 1) : Math.max(0, slow - 1)
    fast = dt < 0.019 ? fast + dt : Math.max(0, fast - 0.25)
    if (slow >= 12 && ratio > floor) size(Math.max(floor, ratio * 0.8))
    else if (fast > 6 && ratio < ceiling) size(Math.min(ceiling, ratio * 1.2))
  }
  return { resize, sample, software }
}
