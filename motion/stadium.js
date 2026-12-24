import { PlaneGeometry } from 'three'

// Distant plantings use a pair of alpha-cutouts from a procedural atlas.
export function trees(ctx, w, h, random) {
  // Branch thickness tapers toward the tips. Leave small breaks in the
  // canopy to let the sky show through on the sunlit edges.
  function branch(x, y, dx, dy, width) {
    ctx.strokeStyle = '#342b24'
    ctx.lineWidth = width
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.quadraticCurveTo(x + 0.5 * dx + random() * 15 - 7, y + dy * 0.68, x + dx, y + dy)
    ctx.stroke()
  }
  function leaves(x, y, rx, ry, lit) {
    ctx.fillStyle = lit ? '#819450' : '#364034'
    for (let i = 0; i < 180; i++) {
      const a = random() * 2 * Math.PI,
        r = Math.sqrt(random())
      ctx.fillRect(x + r * rx * Math.cos(a), y + r * ry * Math.sin(a), 1 + random() * 4, 1 + random() * 3)
    }
  }
  function fork(x, y, dx, dy, width) {
    branch(x, y, dx, dy, width)
    x += dx
    y += dy
    if (width > 3) {
      for (const side of [-1, 1])
        fork(x, y, dx * 0.32 + side * (4 + random() * 26), dy * (0.29 + random() * 0.32), width * 0.56)
    } else {
      for (let j = 0; j < 7; j++) {
        leaves(x + random() * 36 - 18, y + random() * 29 - 11, 13, 9, random() > 0.84)
      }
    }
  }
  ctx.lineCap = 'round'
  ctx.save()
  ctx.translate(39, 0)
  ctx.scale(0.84, 1)
  branch(273, h, -22, -212, 16)
  branch(251, 300, -25, -78, 13)
  fork(251, 300, 116, -95, 10)
  fork(245, 285, -136, -62, 9)
  fork(226, 222, -78, -82, 8)
  fork(226, 222, -14, -89, 10)
  fork(226, 222, 48, -92, 8)
  fork(226, 222, 99, -88, 7)
  ctx.restore()
  branch(768, h, 0, -396, 11)
  for (let i = 0; i < 200; i++) {
    const t = random(),
      r = 31 * Math.sin(t * 2.7) + 2
    leaves(768 + (random() * 2 - 1) * r, t * 420 + 36, 7 + 14 * t, 19, random() > 0.83)
  }
  // The spare strip of the cutout atlas holds the lane stencils.
  ctx.fillStyle = '#cec8b6'
  ctx.font = 'italic 900 51px Arial, sans-serif'
  ctx.textAlign = 'center'
  for (let i = 0; i < 9; i++) ctx.fillText(String(i + 1), 949, 46 + i * 56)
}

function tree(b, x, z, h, column, seed) {
  const shape = new PlaneGeometry(h * (0.84 + 0.51 * seed) * (column ? 0.46 : 1), h)
  const { uv } = shape.attributes
  for (let i = 0; i < uv.count; i++) {
    const u = seed > 0.6 ? 1 - uv.getX(i) : uv.getX(i)
    uv.setX(i, (column ? 0.64 : 0.01) + u * (column ? 0.22 : 0.48))
  }
  const angle = -Math.PI / 2 + seed * 0.5 - 0.25
  const shade = 0.064 + seed * 0.14
  b.emit(shape.rotateY(angle).translate(x, h * 0.46, z), [shade, shade, shade, 16])
}

const charcoal = [0.042, 0.059, 0.067, 17]
const steel = [0.2, 0.22, 0.21, 17]
const chalk = [0.67, 0.66, 0.54, 17]
const concrete = [0.22, 0.19, 0.175, 17]

function floodlight(b, x, z) {
  const s = Math.sign(x)
  b.cyl(x, 6, z, 0.11, 12, steel, 0.067, null, 8)
  b.box(x, 12.6, z, 0.2, 1.36, 3.8, charcoal)
  for (let i = -3; i <= 3; i++)
    for (let j = -1; j <= 1; j++)
      b.box(x - s * 0.12, 12.6 + j * 0.4, z + i * 0.51, 0.17, 0.31, 0.4, [0.79, 0.65, 0.48, 5])
  for (const d of [-1, 1]) b.rod([x, 10.6, z], [x, 12, z + d * 1.6], 0.042, steel)
}

function stands(b, z) {
  // Banked concrete terraces under a cantilevered roof, with a bright edge.
  const span = 32
  for (let i = 0; i < 12; i++) {
    const y = 0.32 + i * 0.34,
      x = -13 - i * 0.85
    b.box(x, y - 0.2, z, 0.86, 0.44, span, concrete)
    b.box(x + 0.2, y + 0.1, z, 0.46, 0.07, span - 1.6, i % 4 === 0 ? chalk : [0.044, 0.155, 0.171, 17])
    b.box(x, y + 0.21, z, 0.09, 0.26, span - 1.6, charcoal)
  }
  b.box(-22.8, 3.6, z, 0.15, 5.3, span, charcoal)
  b.box(-17.9, 6.65, z, 12, 0.18, span, steel, 0, [0, 0, 0.05])
  b.box(-12, 6.98, z, 0.14, 0.34, span, chalk)
  for (const k of [-12, -4, 4, 12]) {
    b.box(-22, 5.5, z + k, 0.29, 3.2, 0.29, steel)
    b.rod([-22, 5.2, z + k], [-12.3, 6.85, z + k], 0.082, charcoal)
    b.rod([-22, 5.45, z + k], [-17, 6.45, z + k], 0.1, chalk)
  }
}

function finishLine(b, z) {
  b.box(0, 0.0004, z, 11.02, 0.001, 0.056, chalk)
  for (let i = 0; i < 9; i++) {
    const x = (4 - i) * 1.22
    const digit = new PlaneGeometry(0.62, 1.15).rotateX(-Math.PI / 2).rotateY(Math.PI)
    const { uv } = digit.attributes
    for (let k = 0; k < uv.count; k++) {
      uv.setXY(k, (925 + uv.getX(k) * 48) / 1024, 1 - ((i + 1 - uv.getY(k)) * 56) / 512)
    }
    b.emit(digit.translate(x, 0.001, z - 0.78), [0.48, 0.46, 0.44, 16])
    b.box(x + 0.54, 0.0004, z - 1.6, 0.1, 0.001, 0.043, chalk)
  }
}

export function stadium(b) {
  for (const s of [-1, 1]) {
    for (const y of [0.48, 0.91]) b.box(s * 9.7, y, 0, 0.046, 0.048, 320, steel)
    b.box(s * 9.7, 0.11, 0, 0.07, 0.29, 320, concrete)
    for (let z = -160; z < 160; z += 3.2) b.box(s * 9.7, 0.45, z, 0.055, 0.92, 0.055, charcoal)
  }
  for (let z = -144; z < 160; z += 32) stands(b, z)
  for (let z = -128; z <= 128; z += 64) {
    finishLine(b, z + 6)
    floodlight(b, 35, z + 9)
    floodlight(b, -23, z - 4)
  }
  // Repeat the sequence exactly at the camera wrap.
  for (let i = 0; i < 93; i++) {
    const z = 64 * b.random() - 32
    const column = i < 11
    const x = column ? 18 + b.random() * 10 : 32 + b.random() * 28
    const height = column ? 2.7 + b.random() * 4.1 : i < 25 ? 5 + b.random() * 7 : 1.9 + b.random() * 3.5
    const seed = b.random()
    for (let offset = -128; offset <= 128; offset += 64) tree(b, x, z + offset, height, column, seed)
  }
}
