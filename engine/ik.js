import { Quaternion, Vector3 } from 'three'

const start = new Vector3(),
  mid = new Vector3(),
  end = new Vector3()
const direction = new Vector3(),
  bend = new Vector3(),
  elbow = new Vector3()
const from = new Vector3(),
  to = new Vector3()
const rotation = new Quaternion(),
  parent = new Quaternion()

function aim(joint, origin, current, desired) {
  from.subVectors(current, origin).normalize()
  to.subVectors(desired, origin).normalize()
  rotation.setFromUnitVectors(from, to)
  if (joint.parent) {
    joint.parent.getWorldQuaternion(parent)
    rotation.multiply(parent).premultiply(parent.invert())
  }
  joint.quaternion.premultiply(rotation).normalize()
}

// Analytic two-link reach in world space. Keep the existing twist and bone
// lengths. The pole is a point on the desired elbow/knee side of the line.
export function solveTwoBoneIK(base, hinge, tip, target, pole) {
  if (tip.parent !== hinge || hinge.parent !== base) throw RangeError('Expected a direct two-bone chain')
  if (!target?.isVector3 || !pole?.isVector3 || !Number.isFinite(target.lengthSq() + pole.lengthSq()))
    throw TypeError('Expected finite Vector3 target and pole')
  base.updateWorldMatrix(true, true)
  start.setFromMatrixPosition(base.matrixWorld)
  mid.setFromMatrixPosition(hinge.matrixWorld)
  end.setFromMatrixPosition(tip.matrixWorld)
  const a = start.distanceTo(mid),
    b = mid.distanceTo(end)
  if (!(a > 0 && b > 0)) throw RangeError('Zero length IK bone')
  direction.subVectors(target, start)
  const reach = direction.length()
  if (reach < 1e-10) direction.subVectors(mid, start)
  direction.normalize()
  const d = Math.max(1e-9, Math.abs(a - b), Math.min(a + b, reach))
  bend.subVectors(pole, start).addScaledVector(direction, -bend.dot(direction))
  if (bend.lengthSq() < 1e-12) bend.subVectors(mid, start).addScaledVector(direction, -bend.dot(direction))
  if (bend.lengthSq() < 1e-12) {
    if (Math.abs(direction.x) < 0.9) bend.set(1, 0, 0)
    else bend.set(0, 1, 0)
    bend.addScaledVector(direction, -bend.dot(direction))
  }
  const along = (a * a - b * b + d * d) / (2 * d)
  elbow
    .copy(start)
    .addScaledVector(direction, along)
    .addScaledVector(bend.normalize(), Math.sqrt(Math.max(0, a * a - along * along)))
  aim(base, start, mid, elbow)
  base.updateWorldMatrix(false, true)
  end.setFromMatrixPosition(tip.matrixWorld)
  const goal = direction.multiplyScalar(d).add(start)
  aim(hinge, elbow, end, goal)
  hinge.updateWorldMatrix(false, true)
  return reach >= Math.abs(a - b) && reach <= a + b
}
