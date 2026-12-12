import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PerspectiveCamera, Vector3 } from 'three'
import { pivot, axis } from '../demos/meridian/observatory.js'
import { findScene, scenes } from '../demos/index.js'
import { Walker } from '../engine/walk.js'

test('the new world shares no lighting files or water simulation with Heliostat', () => {
  const hall = findScene()
  const next = findScene('meridian')
  assert.equal(hall.id, 'heliostat')
  assert.equal(new Set(scenes.map((s) => s.id)).size, scenes.length)
  assert.throws(() => findScene('missing'), /Unknown scene/)
  assert.notEqual(hall.assets.probes, next.assets.probes)
  assert.notEqual(hall.assets.irradiance, next.assets.irradiance)
  assert.notDeepEqual(hall.lighting.sun, next.lighting.sun)
  assert.ok(hall.water && !next.water)
})

test('Meridian’s tour closes and keeps the camera clear of furniture', () => {
  const { views, navigation } = findScene('meridian')
  assert.deepEqual(views.tour(0), views.tour(views.duration))
  const check = ([x, y, z]) => {
    assert.ok(y > 1 && y < 6)
    assert.ok(Math.hypot(x, z) < navigation.radius)
    for (const ob of navigation.obstacles)
      assert.ok(Math.hypot(x - ob.x, z - ob.z) > ob.r, 'camera inside obstacle at ' + x + ', ' + z)
  }
  for (const view of views.presets) check(view)
  for (let n = 0; n < views.duration * 24; n++) check(views.tour(n / 24))
})

test('walking stops at Meridian’s telescope base and outer railing', () => {
  const { navigation } = findScene('meridian')
  const camera = new PerspectiveCamera()
  camera.position.set(0, 1.6, 4)
  const walker = new Walker(camera, navigation)
  walker.move(9, 0)
  assert.ok(camera.position.z >= 1.3 && camera.position.z < 2)
  walker.move(-12, 0)
  assert.ok(Math.abs(camera.position.z - navigation.radius) < 1e-6)
})

test('moving between opposite views stays outside the instrument', () => {
  const { views } = findScene('meridian')
  for (const a of views.presets)
    for (const b of views.presets) {
      let pose = a
      for (let i = 0; i < 90; i++) {
        pose = views.approach(pose, b, 0.15)
        assert.ok(Math.hypot(pose[0], pose[2]) > 2.75)
      }
      assert.ok(Math.hypot(...pose.map((x, j) => x - b[j])) < 0.0001)
    }
})

test('the objective and eyepiece fit the entire tour on wide and narrow screens', () => {
  const { views } = findScene('meridian')
  const side = axis
    .clone()
    .cross(new Vector3(0, 1, 0))
    .normalize()
  const high = side.clone().cross(axis)
  const points = []
  for (const [distance, radius] of [
    [2.41, 0.432],
    [-2.5, 0.125],
    [-1.9, 0.317],
  ]) {
    for (let j = 0; j < 12; j++) {
      const a = (Math.PI * j) / 6
      points.push(
        pivot
          .clone()
          .addScaledVector(axis, distance)
          .addScaledVector(side, radius * Math.cos(a))
          .addScaledVector(high, radius * Math.sin(a)),
      )
    }
  }
  for (const aspect of [390 / 844, 1, 16 / 9]) {
    const camera = new PerspectiveCamera(51, aspect, 0.075, 85)
    for (let frame = 0; frame < views.duration * 24; frame++) {
      views.setView(camera, views.tour(frame / 24))
      camera.updateMatrixWorld()
      for (const pt of points) {
        const p = pt.clone().project(camera)
        assert.ok(
          Math.abs(p.x) < 0.94 && Math.abs(p.y) < 0.94 && Math.abs(p.z) < 1,
          'instrument clipped at frame ' + frame + ' on aspect ' + aspect,
        )
      }
    }
  }
})
