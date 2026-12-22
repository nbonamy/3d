import {
  Bone,
  Group,
  Matrix4,
  Skeleton,
  SkinnedMesh,
  Float32BufferAttribute,
  Uint16BufferAttribute,
} from 'three'

// Joints are listed parent first. The outer group places the whole character
// independently of its bind pose, including when resetting a procedural pose.
export function createRig(joints) {
  if (!Array.isArray(joints) || !joints.length || joints.length > 65536)
    throw RangeError('Expected 1 to 65536 joints')
  const root = new Group()
  const lookup = new Map()
  const bones = []
  for (const { name, parent, position = [0, 0, 0], quaternion = [0, 0, 0, 1] } of joints) {
    if (typeof name !== 'string' || !name || lookup.has(name))
      throw RangeError('Invalid or duplicate bone name: ' + name)
    const anchor = parent == null ? root : bones[lookup.get(parent)]
    if (!anchor) throw RangeError('Unknown bone parent: ' + parent)
    if (position.length !== 3 || !position.every(Number.isFinite))
      throw RangeError('Invalid bone position: ' + name)
    if (quaternion.length !== 4 || !quaternion.every(Number.isFinite) || !Math.hypot(...quaternion))
      throw RangeError('Invalid bone quaternion: ' + name)
    const node = new Bone()
    node.name = name
    node.position.fromArray(position)
    node.quaternion.fromArray(quaternion).normalize()
    anchor.add(node)
    lookup.set(name, bones.length)
    bones.push(node)
  }
  root.updateMatrixWorld(true)
  const skeleton = new Skeleton(bones)
  const rest = bones.map((joint) => joint.matrix.clone())
  function index(name) {
    if (!lookup.has(name)) throw RangeError('Unknown bone: ' + name)
    return lookup.get(name)
  }
  function reset() {
    bones.forEach(({ position, quaternion, scale }, i) => rest[i].decompose(position, quaternion, scale))
    root.updateWorldMatrix(true, true)
  }
  function bind(geometry, weights) {
    const { position } = geometry.attributes
    const indices = new Uint16Array(4 * position.count)
    const values = new Float32Array(4 * position.count)
    for (let i = 0; i < position.count; i++) {
      const row =
        typeof weights === 'function'
          ? weights(position.getX(i), position.getY(i), position.getZ(i), i)
          : weights
      if (typeof row === 'string') {
        indices[4 * i] = index(row)
        values[4 * i] = 1
        continue
      }
      const entries = Object.entries(row ?? {})
      let total = 0
      if (entries.length > 4) throw RangeError('At most four bone weights per vertex')
      for (const [j, [name, weight]] of entries.entries()) {
        if (!Number.isFinite(weight) || weight < 0) throw RangeError('Invalid bone weight')
        total += weight
        indices[4 * i + j] = index(name)
      }
      if (!Number.isFinite(total) || !total) throw RangeError('Expected a positive total bone weight')
      for (let j = 0; j < entries.length; j++) values[4 * i + j] = entries[j][1] / total
    }
    const g = geometry.clone()
    g.setAttribute('skinIndex', new Uint16BufferAttribute(indices, 4))
    g.setAttribute('skinWeight', new Float32BufferAttribute(values, 4))
    const mesh = new SkinnedMesh(g, null)
    mesh.bind(skeleton, new Matrix4())
    return mesh
  }
  return { root, skeleton, bone: (name) => bones[index(name)], reset, bind }
}
