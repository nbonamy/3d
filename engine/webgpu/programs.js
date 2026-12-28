// The offline compiler and runtime must select exactly the same material variant.
export function definesOf(material) {
  return Object.entries(material.defines ?? {}).filter(([, value]) => value !== false)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
}
export function programKey(material) {
  const stages = [definesOf(material), material.vertexShader, material.fragmentShader]
  if (material.profile?.custom) stages.push(material.profile.custom)
  if (material.profile?.planes) stages.push(material.profile.planes)
  if (material.mist || material.horizonCache) stages.push(material.mist, !!material.horizonCache)
  const text = JSON.stringify(stages)
  let a = 0, b = 1
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 16777619)
    b = Math.imul(b, 31) + text.charCodeAt(i)
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36)
}

export function drawList(root) {
  const list = []
  function collect(node) {
    if (!node.visible) return
    if (node.isMesh) list.push(node)
    else if (!node.isScene && node.isObject3D) throw Error('Unsupported WebGPU primitive')
    for (const child of node.children) collect(child)
  }
  collect(root)
  return list.sort((a, b) => Number(a.material.transparent) - Number(b.material.transparent) ||
    a.renderOrder - b.renderOrder)
}

const packedSize = { float: 1, vec2: 2, vec3: 3, vec4: 4 }

// The compiler reserves whole 16-byte slots. Matrix columns, array entries
// and scalar bit patterns match the WGSL uniform address space.
export function writeUniforms(fields, dst, uniforms, camera, ints = new Int32Array(dst.buffer, dst.byteOffset, dst.length), modelView) {
  for (const { name, type, count, offset } of fields) {
    let v
    switch (name) {
      case 'projectionMatrix': v = camera.projectionMatrix; break
      case 'modelViewMatrix': v = modelView ?? camera.matrixWorldInverse; break
      case 'viewMatrix': v = camera.matrixWorldInverse; break
      case 'cameraPosition': {
        // A probe face is a child of the capture camera.
        const world = camera.matrixWorld.elements
        dst[offset] = world[12]
        dst[offset + 1] = world[13]
        dst[offset + 2] = world[14]
        continue
      }
      default: v = uniforms[name]?.value
    }
    if (v == null) continue
    // Packed vector arrays have no padding in application memory. WGSL
    // uniform array elements start on 16-byte boundaries, even vec2.
    if (v instanceof Float32Array) {
      const size = packedSize[type]
      if (v.length !== count * size) throw RangeError('Unexpected WebGPU uniform length for ' + name)
      if (size === 4) dst.set(v, offset)
      else for (let i = 0; i < count; i++)
        for (let j = 0; j < size; j++) dst[offset + i * 4 + j] = v[i * size + j]
      continue
    }
    for (let i = 0; i < count; i++) {
      const item = Array.isArray(v) || ArrayBuffer.isView(v) ? v[i] : v
      const index = offset + i * (type === 'mat4' ? 16 : 4)
      if (type === 'int' || type === 'bool') ints[index] = Number(item)
      else if (type === 'float') dst[index] = item
      else item.toArray(dst, index)
    }
  }
}
