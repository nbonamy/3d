import { createHash } from 'node:crypto'

export function serialize(scene) {
  const { atlasSize, probes } = scene
  const { sun, sunlight, core, skyTint, bulb, bakeLights = [] } = scene.lighting
  if (!Array.isArray(bakeLights)) throw TypeError('Expected a bakeLights array')
  const { geometry, charts, traceCount } = scene.build()
  const { position, pigment } = geometry.attributes
  const data = [
    atlasSize,
    charts.length,
    traceCount / 3,
    ...sun.toArray(),
    ...sunlight,
    ...core.toArray(),
    ...skyTint,
    ...bulb,
    ...probes.lo,
    ...probes.hi,
    ...probes.dims,
  ]
  for (const { x, y, w, h, p, u, v, n } of charts)
    data.push(x, y, w, h, ...p.toArray(), ...u.toArray(), ...v.toArray(), ...n.toArray())
  for (let i = 0; i < traceCount; i += 3) {
    const a = geometry.index.getX(i)
    for (let j = 0; j < 3; j++) {
      const k = geometry.index.getX(i + j)
      data.push(position.getX(k), position.getY(k), position.getZ(k))
    }
    const kd = pigment.getW(a) === 2 ? 0.18 : 1
    data.push(kd * pigment.getX(a), kd * pigment.getY(a), kd * pigment.getZ(a))
  }

  // Append extra point sources after the triangles to preserve chart offsets
  // and the signatures of scenes using only the original core light.
  if (bakeLights.length) {
    const triple = (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite)
    data.push(bakeLights.length)
    for (const light of bakeLights) {
      if (!triple(light?.position) || !triple(light.color) || light.color.some((c) => c < 0))
        throw TypeError('Expected bakeLights with finite XYZ positions and nonnegative RGB colors')
      data.push(...light.position, ...light.color)
    }
  }
  return Buffer.from(new Float32Array(data).buffer)
}

export function digest(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}
