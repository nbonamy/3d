import { Vector3 } from 'three'

// X-ray view of the same world matrices used by the skinning palette.
// Skip the root at ground level and stop at the wrists for readability.
export function skeletonView(canvas, runner) {
  const ctx = canvas.getContext('2d')
  const points = new Map()
  runner.traverse((node) => {
    if (node.isBone && !/^(Root|thumb|index|middle|ring|pinky)/.test(node.name))
      points.set(node, new Vector3())
  })
  function draw(camera) {
    if (canvas.hidden) return
    const scale = Math.min(2, devicePixelRatio)
    const w = canvas.clientWidth,
      h = canvas.clientHeight
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale)
      canvas.height = Math.round(h * scale)
    }
    ctx.setTransform(scale, 0, 0, scale, 0, 0)
    ctx.clearRect(0, 0, w, h)
    for (const [bone, p] of points) {
      p.setFromMatrixPosition(bone.matrixWorld).project(camera)
      p.set(((1 + p.x) * w) / 2, ((1 - p.y) * h) / 2, p.z)
    }
    const size = Math.max(0.68, Math.min(1.35, h / 880))
    ctx.lineJoin = ctx.lineCap = 'round'
    ctx.beginPath()
    for (const [bone, p] of points) {
      const start = points.get(bone.parent)
      if (!start) continue
      ctx.moveTo(start.x, start.y)
      ctx.lineTo(p.x, p.y)
    }
    ctx.strokeStyle = '#0a1c2994'
    ctx.lineWidth = size * 6
    ctx.stroke()
    ctx.strokeStyle = '#fff6db'
    ctx.lineWidth = size * 3
    ctx.stroke()
    ctx.lineWidth = size * 2
    ctx.strokeStyle = '#212031'
    for (const [bone, p] of points) {
      const small = /^(spine|clavicle|neck|ball)/.test(bone.name)
      ctx.beginPath()
      ctx.arc(p.x, p.y, size * (small ? 3.2 : 5.2), 0, Math.PI * 2)
      ctx.fillStyle = small ? '#fff6db' : '#ffc261'
      ctx.fill()
      ctx.stroke()
    }
  }
  return draw
}
