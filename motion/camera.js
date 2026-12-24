import { MathUtils } from 'three'

const views = [
  { angle: -1.12, elevation: -0.02 },
  { angle: -Math.PI / 2, elevation: 0.04 },
  { angle: 0, elevation: 0.05 },
  { angle: Math.PI, elevation: 0.23 },
]

export function orbit(canvas, camera, invalidate) {
  let index = 0,
    zoom = 1,
    offset = 0
  let { angle, elevation } = views[0]
  const pointers = new Map()
  function distance() {
    const [a, b] = pointers.values()
    return Math.hypot(a.x - b.x, a.y - b.y)
  }
  function magnify(ratio, y) {
    const previous = zoom
    zoom = MathUtils.clamp(zoom * ratio, 0.4, 1.65)
    // Keep the part being inspected under the pointer as the lens moves in.
    const limit = Math.max(0, 0.48 * (1 - zoom))
    offset = MathUtils.clamp(offset + (previous - zoom) * (0.5 - y / innerHeight), -limit, limit)
    invalidate()
  }
  canvas.onpointerdown = (event) => {
    canvas.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, event)
  }
  canvas.onlostpointercapture = (event) => pointers.delete(event.pointerId)
  canvas.onpointermove = (event) => {
    const before = pointers.get(event.pointerId)
    if (!before) return
    const pinch = pointers.size >= 2 && distance()
    pointers.set(event.pointerId, event)
    if (pinch) {
      const [a, b] = pointers.values()
      return magnify(pinch / Math.max(distance(), 1), (a.y + b.y) / 2)
    }
    angle -= (event.x - before.x) * 0.007
    elevation = MathUtils.clamp(elevation + (event.y - before.y) * 0.006, -0.26, 1.44)
    invalidate()
  }
  canvas.onwheel = (event) => {
    event.preventDefault()
    magnify(Math.exp(event.deltaY * (event.ctrlKey ? 0.009 : 0.001)), event.y)
  }
  function change() {
    index = (index + 1) % views.length
    angle = views[index].angle
    elevation = views[index].elevation
    zoom = 1
    offset = 0
    invalidate()
  }
  canvas.ondblclick = () => {
    index = -1
    change()
  }
  let top
  function measure() {
    top = document.querySelector('#motions').getBoundingClientRect().top
  }
  function follow(z, jump, focus) {
    // Reserve room for the transport bar, including its second row on phones.
    const bottom = top
    const lower = innerHeight - bottom
    const upper = Math.min(95, innerHeight * 0.11)
    const room = Math.max(0.45, (bottom - upper) / innerHeight)
    const span = Math.max((2.12 + 0.76 * jump) / room, 1.85 / camera.aspect)
    const height = Math.max(
      0.18,
      0.94 + 0.38 * jump + span * (offset - (0.5 * (lower - upper)) / innerHeight),
    )
    const radius = (span * zoom) / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const y = Math.max(0.13, height + radius * Math.sin(elevation))
    const xz = radius * Math.cos(elevation)
    const aim = z + 0.1
    camera.position.set(Math.sin(angle) * xz, y, aim + Math.cos(angle) * xz)
    focus.set(0, height, aim)
    camera.lookAt(focus)
  }
  return { change, follow, measure }
}
