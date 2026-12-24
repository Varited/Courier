import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh } from './mesh.js'
import { Game, intersect } from './game.js'
import { depot } from './depot.js'
import { guard } from './actors.js'
import { weapon } from './weapon.js'

const mesh = new Mesh()
const level = depot(mesh)
const start = () => new Game(level)

test('static geometry is finite and has the expected vertex layout', () => {
  assert.ok(mesh.data.length > 10000)
  assert.equal(mesh.data.length % (12 * 3), 0)
  assert.ok(mesh.data.every(Number.isFinite))
})

test('parallel rays, origins inside cover and boxes behind the camera', () => {
  const wall = [-1, 0, -3, 1, 3, -2]
  assert.equal(intersect([0, 1, 0], [0, 0, -1], wall), 2)
  assert.equal(intersect([0, 1, -2.5], [0, 0, -1], wall), 0)
  assert.equal(intersect([2, 1, 0], [0, 0, -1], wall), Infinity)
  assert.equal(intersect([0, 1, 0], [0, 0, 1], wall), Infinity)
})

test('player cannot cross walkway windows, can reach the hall and ascend the stairs', () => {
  const game = start()
  for (let i = 0; i < 100; i++) game.move(.1, 0)
  assert.ok(game.x < 2.4)
  game.x = 0
  for (let i = 0; i < 180; i++) game.move(0, -.1)
  assert.ok(game.z < -1.9)
  for (let i = 0; i < 80; i++) game.move(.1, 0)
  for (let i = 0; i < 120; i++) game.move(0, -.1)
  assert.equal(game.y, 3.8)
})

test('solid cover intercepts shots, reload replenishes a magazine only after its animation', () => {
  const game = start()
  game.enemies = [{...game.enemies[0], x:0, z:12}]
  game.pitch = game.yaw = 0
  game.shoot()
  assert.equal(game.enemies[0].health, 0)
  assert.equal(game.ammo, 29)
  game.reload()
  game.tick(.1, {})
  game.shoot()
  assert.equal(game.ammo, 29)
  for (let i = 0; i < 140; i++) game.tick(.02, {})
  assert.equal(game.ammo, 30)
  const covered = new Game({...level, walls: [...level.walls, [-1,0,13,1,3,14]]})
  covered.enemies[0].x = 0
  covered.enemies[0].z = 12
  covered.shoot()
  assert.ok(covered.enemies[0].health > 0)
})

test('extraction requires a clear depot and terminal states stop the clock', () => {
  const game = start()
  game.x = 0
  game.z = -21
  game.tick(.01, {})
  assert.equal(game.result, null)
  game.enemies = []
  game.tick(.01, {})
  assert.equal(game.result, 'win')
  const elapsed = game.time
  game.tick(.1, {})
  assert.equal(game.time, elapsed)
})

test('all guard positions can be engaged on a complete run to extraction', () => {
  const game = start()
  // Aim at visible heads along the centre line without bypassing cover or fire rate.
  for (let i = 0; i < 800 && !game.result; i++) {
    for (const a of game.enemies) {
      if (!a.health || game.cooldown) continue
      const d = [a.x-game.x, a.y+1.6-game.eye[1], a.z-game.z]
      const distance = Math.hypot(...d)
      if (game.obstruction(game.eye,d.map(v=>v/distance)) < distance) continue
      game.yaw = Math.atan2(d[0],-d[2])
      game.pitch = Math.asin(d[1]/distance)
      game.shoot()
    }
    game.yaw = game.pitch = 0
    game.tick(1/90,{front:1,sprint:true})
  }
  assert.equal(game.remaining,0)
  assert.equal(game.result,'win')
})

test('exposure to guard fire ends a run, and a fresh run resets damage', t => {
  t.mock.method(Math,'random',()=>0)
  const game = start()
  for(let i=0; i<1800 && !game.result; i++) game.tick(1/90,{})
  assert.equal(game.result,'lost')
  assert.equal(start().health,100)
})

test('animated equipment and guard poses have finite vertex data', () => {
  const model = new Mesh(), actor = start().enemies[0]
  for (const phase of [0,.25,.5,.75,1]) {
    model.offset = 0
    weapon(model,{aim:phase,kick:1-phase,reload:phase,time:phase})
    guard(model,{...actor,death:phase,hit:phase,flash:phase,moving:true})
    assert.ok(model.data.every(Number.isFinite))
  }
})
