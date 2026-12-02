export interface GlassShape {
  width: number
  height: number
  radius: number
  /** Width of the curved rim, px. Inside it the glass is flat and nothing bends. */
  bezel: number
  /** Refractive index of the glass. */
  ior: number
  /** Height of the flat top above the backdrop, in bezel widths. */
  thickness?: number
}

export interface GlassMaps {
  width: number
  height: number
  /** RGBA: R/G = x/y displacement around 128, normalised to `maxDisplacement`. */
  displacement: Uint8ClampedArray
  /** Largest displacement in px; feDisplacementMap's scale is twice this. */
  maxDisplacement: number
}

/** Convex squircle cross-section: 0 at the edge, 1 where the bezel meets the flat top. */
export function surfaceHeight(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return Math.pow(1 - Math.pow(1 - t, 4), 1 / 4)
}

function surfaceSlope(x: number): number {
  const e = 1e-3
  const a = Math.max(0, x - e)
  const b = Math.min(1, x + e)
  return (surfaceHeight(b) - surfaceHeight(a)) / (b - a)
}

/**
 * Sideways shift of a vertical ray through the rim at `x` (0 = edge, 1 = bezel end),
 * in units of the bezel width: the ray bends at the curved top (Snell) and travels
 * down through the glass's local thickness.
 */
export function refractionOffset(x: number, ior: number): number {
  if (x >= 1) return 0
  const slope = surfaceSlope(x)
  const incidence = Math.atan(slope)
  const refracted = Math.asin(Math.sin(incidence) / ior)
  return Math.tan(incidence - refracted) * surfaceHeight(x)
}

/** Signed distance to a rounded rect centred at the origin (negative inside) and its outward normal. */
function roundedRect(px: number, py: number, hw: number, hh: number, r: number): { dist: number; nx: number; ny: number } {
  const qx = Math.abs(px) - (hw - r)
  const qy = Math.abs(py) - (hh - r)
  const sx = Math.sign(px) || 1
  const sy = Math.sign(py) || 1
  if (qx > 0 && qy > 0) {
    const len = Math.hypot(qx, qy)
    return { dist: len - r, nx: (qx / len) * sx, ny: (qy / len) * sy }
  }
  if (qx > qy) return { dist: qx - r, nx: sx, ny: 0 }
  return { dist: qy - r, nx: 0, ny: sy }
}

export function buildGlassMaps(shape: GlassShape): GlassMaps {
  const width = Math.max(1, Math.round(shape.width))
  const height = Math.max(1, Math.round(shape.height))
  const hw = width / 2
  const hh = height / 2
  const radius = Math.min(shape.radius, hw, hh)
  const bezel = Math.max(1, Math.min(shape.bezel, hw, hh))
  const displacement = new Uint8ClampedArray(width * height * 4)

  const samples = 64
  const profile = new Float32Array(samples + 1)
  let peak = 0
  for (let i = 0; i <= samples; i++) {
    profile[i] = refractionOffset(i / samples, shape.ior)
    peak = Math.max(peak, profile[i])
  }
  const maxDisplacement = peak * bezel * (shape.thickness ?? 1)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const { dist, nx, ny } = roundedRect(x + 0.5 - hw, y + 0.5 - hh, hw, hh, radius)
      const depth = -dist
      displacement[i] = 128
      displacement[i + 1] = 128
      displacement[i + 3] = 255
      if (depth < 0 || depth >= bezel) continue

      const t = depth / bezel
      const offset = profile[Math.round(t * samples)]
      const amount = peak > 0 ? offset / peak : 0
      displacement[i] = 128 - nx * amount * 127
      displacement[i + 1] = 128 - ny * amount * 127
    }
  }
  return { width, height, displacement, maxDisplacement }
}
