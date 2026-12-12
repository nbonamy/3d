import { createHall, atlasSize, sun, sunlight, probes, core } from '../src/hall.js'
import { createHash } from 'node:crypto'

export function serialize() {
  const { geometry, charts, traceCount } = createHall()
  const { position, pigment } = geometry.attributes
  const data = [
    atlasSize,
    charts.length,
    traceCount / 3,
    ...sun.toArray(),
    ...sunlight,
    ...core.toArray(),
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

  return Buffer.from(new Float32Array(data).buffer)
}

export function digest(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}
