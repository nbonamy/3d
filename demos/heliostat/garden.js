import { BufferGeometry, Float32BufferAttribute, Vector3 } from 'three'

// Each leaf has two folded lobes on either side of a raised midrib.
// Build directly into indexed buffers, including the thin stems.
export function garden(random) {
  const points = [],
    uv = [],
    indices = [],
    colors = []
  const v = (x, y, z) => new Vector3(x, y, z)
  const vertex = (p, u, t, tint) => {
    points.push(p.x, p.y, p.z)
    uv.push(u, t)
    colors.push(...tint, 6)
    return points.length / 3 - 1
  }
  function blade(root, dir, right, length, tint) {
    const u = dir.clone().normalize(),
      w = right.clone().normalize()
    const mid = root.clone().addScaledVector(u, length * 0.4)
    const tip = root.clone().addScaledVector(u, length)
    const ridge = w
      .clone()
      .cross(u)
      .normalize()
      .multiplyScalar(length * 0.125)
    const i = vertex(root, 0, 0.5, tint)
    vertex(mid.clone().add(ridge), 0.4, 0.5, tint)
    vertex(tip, 1, 0.5, tint)
    for (let sign of [-1, 1]) {
      vertex(mid.clone().addScaledVector(w, sign * length * 0.32), 0.4, (sign + 1) / 2, tint)
      vertex(
        root
          .clone()
          .addScaledVector(w, sign * length * 0.21)
          .addScaledVector(u, length * 0.05),
        0.05,
        0.5 + sign * 0.33,
        tint,
      )
    }
    for (const j of [0, 1, 4, 4, 1, 3, 3, 1, 2, 0, 6, 1, 6, 5, 1, 5, 2, 1]) indices.push(i + j)
  }
  const twig = [0.088, 0.054, 0.019]
  function stem(a, b) {
    const d = v(0.005, 0, 0.004)
    const k = vertex(a.clone().add(d), 0, 0, twig)
    vertex(a.clone().sub(d), 1, 0, twig)
    vertex(b.clone().add(d), 0, 1, twig)
    vertex(b.clone().sub(d), 1, 1, twig)
    indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3)
  }
  function vine(start, length) {
    let p = start,
      angle = random() * 6.28
    if (start.y < 5) stem(v(Math.sign(start.x) * 7.74, 4.17, start.z), start)
    else if (start.y < 8) stem(v(Math.sign(start.x) * 8.35, 7, start.z), start)
    else stem(v(start.x, 9.27, -6.84), start)
    for (let i = 0; i < length; i++) {
      const q = p
        .clone()
        .add(v(random() * 0.046 - 0.023, -0.059 - random() * 0.039, random() * 0.066 - 0.033))
      stem(p, q)
      angle += 2.41 + random() * 0.45
      const l = (0.125 + 0.155 * random()) * (1 - (0.57 * i) / length)
      const direction = v(Math.cos(angle), -0.35 - random(), Math.sin(angle))
      const side = v(-Math.sin(angle), random() - 0.5, Math.cos(angle))
      const scale = 0.35 + 0.75 * random()
      if (random() > 0.12)
        blade(q, direction, side, l, [scale * (0.071 + random() * 0.09), scale * 0.206, scale * 0.039])
      p = q
    }
  }
  for (const side of [-1, 1]) {
    for (const [z, amount] of [
      [-6.5, 21],
      [-3.4, 10],
      [-0.3, 4],
      [2.9, 23],
      [5.9, 12],
      [9, 5],
    ]) {
      for (let i = 0; i < amount; i++) {
        const dz = (random() + random() - 1) * 1.32
        const count = 3 + Math.pow(random(), 2) * (amount * 1.72 + 6)
        vine(v(side * (7.41 + random() * 0.182), 4.24 + random() * 0.11, z + dz), count)
      }
      for (let i = 0; i < amount * 0.52; i++) {
        vine(v(side * (7.82 + random() * 0.17), 6.95, z + random() * 1.82 - 0.91), 3 + random() * 18)
      }
    }
    for (let i = 0; i < 13; i++) {
      vine(v(side * (3.4 + random() * 0.74), 9.22, -6.51 + random() * 0.14), 8 + random() * 64)
    }
  }
  // Windblown leaves caught by the sides of the causeway and the waterline.
  for (let i = 0; i < 334; i++) {
    const s = random() < 0.5 ? -1 : 1
    const x = s * (1.22 + Math.pow(random(), 1.85) * 6.19)
    const z = random() * 14.9 - 3
    if (x * x + z * z < 8.25) continue
    const angle = random() * 6.283
    const l = 0.048 + 0.113 * random()
    blade(
      v(x, 0.009, z),
      v(Math.cos(angle), 0.008, Math.sin(angle)),
      v(Math.sin(angle), 0.018, -Math.cos(angle)),
      l,
      [0.24 + random() * 0.44, 0.071 + random() * 0.165, 0.019],
    )
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(points, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setAttribute('pigment', new Float32BufferAttribute(colors, 4))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}
