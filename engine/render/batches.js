import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  FrontSide,
  Mesh,
  ShaderMaterial,
  StaticDrawUsage,
} from 'three'

// Partition stable topology once. Views share every vertex buffer, so
// gl_VertexID, palette lookups and live update ranges remain unchanged.
function partition(source, classify, groups) {
  const { index } = source
  const length = index?.count ?? source.attributes.position.count
  const at = index ? (i) => index.getX(i) : (i) => i
  const counts = Array(groups).fill(0)
  const ids = new Uint8Array(length / 3)
  for (let i = 0; i < length; i += 3) {
    const id = classify(at(i))
    ids[i / 3] = id
    if (id < groups) counts[id] += 3
  }
  if (groups === 1 && counts[0] === length) return source
  const geometry = new BufferGeometry()
  geometry.attributes = source.attributes
  let size = 0
  const offsets = counts.map((count, i) => {
    const first = size
    if (count) geometry.addGroup(first, count, i)
    size += count
    return first
  })
  const Index = index?.array.constructor ?? Uint32Array
  const data = new Index(size)
  for (let i = 0; i < length; i += 3) {
    const id = ids[i / 3]
    if (id >= groups) continue
    let j = offsets[id]
    data[j++] = at(i)
    data[j++] = at(i + 1)
    data[j++] = at(i + 2)
    offsets[id] = j
  }
  geometry.setIndex(new BufferAttribute(data, 1))
  return geometry
}

// Wait until the first draw. Streamed worlds can attach dynamic buffers
// between loading a scene and presenting its first frame.
export function batches(scene, mesh, world, passes) {
  let state
  const init = () => (state ??= prepare(scene, mesh, world, passes))
  return {
    cast(renderer, light) {
      init().cast(renderer, light)
    },
    render(renderer, camera) {
      init().render(renderer, camera)
    },
    dispose() {
      state?.dispose()
    },
  }
}

// Secondary passes keep the original mesh and clipping rules. The primary
// draw can omit discard from solid surfaces, including open two-sided ones.
function prepare(scene, mesh, world, { shadowMaterial, glass: glazing, blend, direct }) {
  const { geometry: source, material } = mesh
  const { rendering = {}, surfaces } = world
  const { sections = {}, materials = {} } = rendering
  const { types = {}, frontSide = [] } = materials
  const {
    index,
    attributes: { pigment },
  } = source
  const basic = !shadowMaterial
  const glass = basic ? undefined : types.tintedGlass
  const hidden = new Set(sections.hidden)
  const scenery = new Set(sections.scenery)
  const excluded = new Set([...hidden, ...scenery, ...(sections.overviewOnly ?? [])])
  const noShadow = new Set(sections.nonCasters)
  const closed = new Set(frontSide)
  const { stride } = sections
  const alpha = types.cutout != null || (!basic && (types.mesh != null || scenery.size))
  const separate = glass != null || surfaces.blended.size > 0
  const prepass = rendering.depthPrepass && !surfaces.custom && !material.defines.FLOOR_OPENINGS
  const special = alpha || separate || prepass || hidden.size || closed.size
  const filterShadow = !basic && rendering.shadow !== false && (separate || excluded.size || noShadow.size)
  const baseVersion = pigment.version,
    indexVersion = index?.version
  const complete = () =>
    source.drawRange.start === 0 &&
    source.drawRange.count >= (index?.count ?? pigment.count) &&
    source.index === index &&
    index?.version === indexVersion &&
    source.attributes.pigment === pigment &&
    pigment.version === baseVersion
  const fixed = !direct && complete() && pigment.usage === StaticDrawUsage && (!index || index.usage === StaticDrawUsage)
  const part = stride ? (code) => Math.floor((code + 0.5) / stride) : () => 0
  const kind = stride ? (code) => Math.floor(code + 0.5) % stride : (code) => code
  const translucent = (id) => id === glass || surfaces.blended.has(id)
  const transparent = []
  function layer(mesh, accepts) {
    if (!mesh || !fixed) return
    const subset = partition(source, (i) => (accepts(kind(pigment.getW(i))) ? 0 : 1), 1)
    if (subset !== source) transparent.push({ mesh, subset })
  }
  layer(glazing, (id) => id === glass)
  layer(blend, (id) => surfaces.blended.has(id))
  const caster = shadowMaterial && new Mesh(source, shadowMaterial)
  const shadowIndex =
    fixed && filterShadow
      ? partition(
          source,
          (i) => {
            const code = pigment.getW(i),
              id = kind(code)
            return excluded.has(part(code)) || noShadow.has(id) || translucent(id) ? 1 : 0
          },
          1,
        )
      : source
  const primary =
    fixed && special
      ? partition(
          source,
          (i) => {
            const code = pigment.getW(i),
              id = kind(code),
              section = part(code)
            if (hidden.has(section) || translucent(id)) return 3
            if (id === types.cutout || (!basic && (id === types.mesh || scenery.has(section)))) return 2
            return closed.has(id) ? 1 : 0
          },
          3,
        )
      : source
  const created = []
  function variant(side, depth = false) {
    const result = new ShaderMaterial({
      side,
      uniforms: material.uniforms,
      glslVersion: material.glslVersion,
      defines: { ...material.defines, SOLID_BATCH: 1 },
      vertexShader: material.vertexShader,
      colorWrite: !depth,
      fragmentShader: depth ? 'out vec4 frag;void main(){frag=vec4(0.);}' : material.fragmentShader,
    })
    created.push(result)
    return result
  }
  const split = primary !== source
  const solid = split || (!alpha && material.defines.SECONDARY_CLIP) ? variant(DoubleSide) : material
  const colors = split ? [solid, closed.size && variant(FrontSide), material] : solid
  let early
  if (split && prepass) {
    early = new Mesh(primary, [variant(DoubleSide, true), closed.size && variant(FrontSide, true)])
    early.renderOrder = -10
    early.visible = false
    scene.add(early)
  }
  function bounds(geometry) {
    if (geometry === source) return
    if (!source.boundingSphere) source.computeBoundingSphere()
    geometry.boundingSphere = source.boundingSphere
  }
  return {
    cast(renderer, light) {
      caster.geometry = complete() ? shadowIndex : source
      bounds(caster.geometry)
      renderer.render(caster, light)
    },
    render(renderer, camera) {
      const current = complete()
      for (const layer of transparent) layer.mesh.geometry = current ? layer.subset : source
      if (!mesh.visible || !current) {
        renderer.render(scene, camera)
        return
      }
      bounds(primary)
      mesh.geometry = primary
      mesh.material = colors
      if (early) early.visible = true
      try {
        renderer.render(scene, camera)
      } finally {
        if (early) early.visible = false
        mesh.geometry = source
        mesh.material = material
      }
    },
    dispose() {
      if (primary !== source) primary.dispose()
      if (shadowIndex !== source) shadowIndex.dispose()
      for (const layer of transparent) layer.subset.dispose()
      for (const resource of created) resource.dispose()
    },
  }
}
