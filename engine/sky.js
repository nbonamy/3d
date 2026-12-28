import * as T from 'three'
import { createCloudNoise } from './clouds.js'
import common from './shaders/common.glsl.js'
import sky from './shaders/sky.glsl.js'
import air from './shaders/air.frag.js'
import clouds from './shaders/clouds.frag.js'
import stars from './shaders/stars.glsl.js'

export function cloudVolume() {
  const size = 64
  const texture = new T.Data3DTexture(createCloudNoise(size), size, size, size)
  texture.wrapS = texture.wrapT = texture.wrapR = T.RepeatWrapping
  texture.minFilter = texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  return texture
}

function panorama(width, format) {
  return new T.WebGLRenderTarget(width, width / 4, {
    depthBuffer: false,
    type: T.HalfFloatType,
    ...format,
    wrapS: T.RepeatWrapping,
  })
}

// A rotation-only box is behind opaque geometry and ahead of transparent
// particles in the render order, including the mirror and the lighting probe.
export const skyVertex = /* glsl */ `
out vec3 direction;
void main(){
    direction=position;
    gl_Position=(projectionMatrix*vec4(mat3(viewMatrix)*position,1.)).xyww;
}
`

export function createSky(world, uniforms, volume, shader, post, draw, maxSize, rgb) {
  const {
    night = false,
    moonRadius = 0.018,
    stars: brightness = 1,
    cover = 0.08,
    offset = 0,
  } = world.atmosphere ?? {}
  const below = new T.Vector3(0, -1, 0)
  const sun = world.lighting.sun
  const airView = panorama(256, rgb)
  const fast = panorama(512)
  const full = panorama(Math.min(maxSize, 2560))
  Object.assign(uniforms, {
    panorama: { value: world.skyMap },
    solar: { value: (night ? below : sun).clone() },
    lunar: { value: (night ? sun : below).clone() },
    skyWeather: { value: new T.Vector4(cover, 0, 0, 0) },
    skyStyle: { value: new T.Vector3(moonRadius, brightness, offset) },
    starAngle: { value: 0 },
    skyMap: { value: null },
    weatherVolume: { value: volume },
  })
  const scatter = post(common + sky + air)
  const layers = post(common + sky + clouds, {
    ...uniforms,
    clearAir: { value: airView.texture },
    cloudSteps: { value: 0 },
  })
  const fragment =
    common +
    sky +
    stars +
    (world.skyMap ? 'uniform sampler2D panorama;\n' : '') +
    world.sky +
    `
in vec3 direction;
out vec4 color;
void main(){color=vec4(atmosphere(normalize(direction)),1.);}
`
  const material = shader(skyVertex, fragment, uniforms, { side: T.BackSide, depthWrite: false })
  const mesh = new T.Mesh(new T.BoxGeometry(2, 2, 2), material)
  mesh.frustumCulled = false
  mesh.renderOrder = 1000

  // Keep the direction below the horizon during twilight even when the shadow
  // caster switches to the moon. Lamps and camera cuts don't dirty the sky.
  let dirty = true,
    framesToRefine = 0
  function set({ sun, moon, weather, rotation = 0 }) {
    const solar = uniforms.solar.value,
      lunar = uniforms.lunar.value,
      current = uniforms.skyWeather.value
    uniforms.starAngle.value = rotation
    if (solar.equals(sun) && lunar.equals(moon) && current.toArray().every((v, i) => v === weather[i])) return
    solar.copy(sun)
    lunar.copy(moon)
    current.fromArray(weather)
    dirty = true
  }
  function update() {
    if (!dirty) {
      if (framesToRefine === 0) return false
      framesToRefine--
      if (framesToRefine > 0) return false
    }
    // Use the small map while the time slider moves. Reuse both buffers.
    const quick = dirty && uniforms.skyMap.value !== null
    if (dirty) draw(airView, scatter)
    const target = quick ? fast : full
    layers.uniforms.cloudSteps.value = quick ? 15 : 44
    draw(target, layers)
    uniforms.skyMap.value = target.texture
    dirty = false
    framesToRefine = quick ? 3 : 0
    return true
  }
  function dispose() {
    for (const r of [airView, fast, full, scatter, layers, mesh.geometry, material]) r.dispose()
  }
  function invalidate() {
    dirty = true
    uniforms.skyMap.value = null
  }
  return { mesh, set, update, dispose, invalidate, scatter, layers }
}
