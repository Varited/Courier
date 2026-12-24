import { Game, clamp } from './game.js'
import { Mesh } from './mesh.js'
import { depot } from './depot.js'
import { renderer } from './renderer.js'
import { Sound } from './sound.js'

const $=id=>document.getElementById(id)
const view=$('view'), dialog=$('dialog'), sound=new Sound()
const touch=matchMedia('(pointer:coarse)').matches
const options={sensitivity:1,motion:1,grain:true,scale:touch?.8:1}
const mesh=new Mesh(), level=depot(mesh)
let game=new Game(level,sound), mode='menu', muted=false, draw
let keys=new Set(), fire=false, aim=false, stickX=0, stickY=0, lastHit=-1
const clock=seconds=>[seconds/3600,seconds/60%60,seconds%60]
  .map(n=>String(Math.floor(n)).padStart(2,'0')).join(':')

function clearInput() {
  keys.clear()
  fire=aim=false
  stickX=stickY=0
  $('stick').firstElementChild.style.transform=''
}
function screen(state) {
  mode=document.body.dataset.mode=state
  $('hud').hidden=state!=='play'
  clearInput()
  if(state==='play') return
  document.exitPointerLock?.()
  sound.pause(state==='pause')
  $('restart').hidden=state!=='pause'
  $('title').textContent={menu:'Dead Air',pause:'Paused',lost:'Signal lost',win:'Extracted'}[state]
  $('category').textContent={menu:'Bodycam FPS',pause:'Recording paused',lost:'Mission failed',win:'Mission complete'}[state]
  $('action').textContent={menu:'Deploy',pause:'Resume',lost:'Retry',win:'Replay'}[state]
  $('info').textContent=state==='win'?`${Math.round(game.hits/game.shots*100)}% accuracy`:
    `${game.remaining} hostile${game.remaining===1?'':'s'}`
}
function deploy(restart=false) {
  if(!draw || mode==='play' || dialog.open) return
  if(mode!=='pause' || restart) {
    game=new Game(level,sound)
    lastHit=-1
  }
  screen('play')
  sound.start()
  sound.pause(false)
  if(!touch && view.requestPointerLock) {
    // Embedded browsers can deny pointer lock. Drag or use arrow keys there.
    try { view.requestPointerLock()?.catch(()=>{}) } catch {}
  }
  document.activeElement?.blur()
}
$('deploy').onclick=()=>deploy()
$('restart').onclick=()=>deploy(true)
$('pause').onclick=()=>screen('pause')
$('audio').onclick=()=>{
  muted=!muted
  sound.mute(muted)
  $('audio').classList.toggle('muted',muted)
  $('audio').ariaLabel=$('audio').title=muted?'Enable sound':'Mute sound'
}
for(const id of ['help','settings']) $(id).onclick=()=>{
  $('preferences').hidden=id!=='settings'
  $('controls').hidden=id!=='help'
  dialog.showModal()
}
$('close').onclick=()=>dialog.close()
for(const key of Object.keys(options)) {
  const input=$(key)
  if(input.type!=='checkbox') input.value=options[key]
  input.oninput=()=>{ options[key]=input.type==='checkbox'?input.checked:Number(input.value) }
}
if(!document.fullscreenEnabled) $('full').hidden=true
$('full').onclick=()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()

function look(dx,dy) {
  const k=.0023*options.sensitivity*(1-game.aim*.4)
  game.yaw+=dx*k
  game.pitch=clamp(game.pitch-dy*k,-1.44,1.44)
}
document.addEventListener('keydown',e=>{
  if(dialog.open) return
  if(mode!=='play') {
    if(e.code==='Enter' && !e.repeat && document.activeElement.tagName!=='BUTTON') deploy()
    return
  }
  if(e.code==='KeyP'||e.code==='Escape') return screen('pause')
  if(e.code==='KeyR') game.reload()
  keys.add(e.code)
  if(e.code==='Space'||e.code.startsWith('Arrow')) e.preventDefault()
})
document.addEventListener('keyup',e=>keys.delete(e.code))
document.addEventListener('pointerlockchange',()=>{
  if(mode==='play'&&!document.pointerLockElement) screen('pause')
})
window.addEventListener('blur',()=>{ if(mode==='play') screen('pause') })
document.addEventListener('visibilitychange',()=>{ if(document.hidden&&mode==='play') screen('pause') })
document.addEventListener('contextmenu',e=>e.preventDefault())
document.addEventListener('mousemove',e=>{
  if(mode==='play' && (document.pointerLockElement||e.buttons)) look(e.movementX,e.movementY)
})
document.addEventListener('mousedown',e=>{
  if(mode!=='play'||touch) return
  if(e.button===0) { fire=true; game.shoot() }
  if(e.button===2) aim=true
})
document.addEventListener('mouseup',e=>{
  if(touch) return
  if(e.button===0) fire=false
  if(e.button===2) aim=false
})
function capture(id,start,move,stop) {
  const el=$(id)
  el.onpointerdown=e=>{
    if(mode!=='play'||e.pointerType==='mouse') return
    el.setPointerCapture(e.pointerId)
    start(e)
  }
  el.onpointermove=e=>{ if(el.hasPointerCapture(e.pointerId)) move?.(e) }
  el.onlostpointercapture=stop
}
let finger
capture('view',e=>{ finger=e },e=>{
  look((e.clientX-finger.clientX)*2,(e.clientY-finger.clientY)*2)
  finger=e
})
function stick(e) {
  const rect=$('stick').getBoundingClientRect()
  stickX=clamp((e.clientX-rect.left-53)/32,-1,1)
  stickY=clamp((e.clientY-rect.top-53)/32,-1,1)
  $('stick').firstElementChild.style.transform=`translate(${stickX*32}px,${stickY*32}px)`
}
capture('stick',stick,stick,()=>{
  stickX=stickY=0
  $('stick').firstElementChild.style.transform=''
})
capture('fire',()=>{fire=true;game.shoot()},null,()=>{fire=false})
$('aim').onclick=()=>{aim=!aim}
$('load').onclick=()=>game.reload()

function play(dt) {
  const key=name=>Number(keys.has(name))
  const input={
    side:key('KeyD')-key('KeyA')+stickX,front:key('KeyW')-key('KeyS')-stickY,
    sprint:key('ShiftLeft')||key('ShiftRight')||stickY<-.95,aim:aim||key('KeyQ'),fire:fire||key('Space')
  }
  look((key('ArrowRight')-key('ArrowLeft'))*dt*670,(key('ArrowDown')-key('ArrowUp'))*dt*490)
  const hits=game.hits
  // Substep slow frames so no movement step can skip a stair or wall.
  while(dt>0) {
    const step=Math.min(dt,1/90)
    game.tick(step,input)
    dt-=step
  }
  if(game.hits!==hits||game.enemies.some(a=>a.hit>.8)) lastHit=game.time
  $('clock').textContent=clock(game.time)
  $('health').textContent=game.health
  $('ammo').textContent=game.loading?'Reloading':`${String(game.ammo).padStart(2,'0')} / 30`
  $('mission').textContent=game.remaining?`Clear depot  //  ${game.remaining} left`:'Extract  //  Green exit'
  $('reticle').classList.toggle('hit',game.time-lastHit<.12)
  $('reticle').hidden=game.aim>.8 && game.time-lastHit>.12
  $('tip').textContent=!game.ammo&&!game.loading?'R  /  Reload':
    game.time<5&&!touch?(document.pointerLockElement?'WASD move  ·  Right click aim  ·  Left click fire  ·  R reload':'WASD move  ·  Arrows look  ·  Q aim  ·  Space fire'):''
  if(game.result) screen(game.result)
}

let previous=0
function frame(ms) {
  if(mode==='menu' && ms-previous<32) return requestAnimationFrame(frame)
  const dt=Math.min(.1,(ms-previous)*.001)
  previous=ms
  if(mode==='play') play(dt)
  draw(game,ms*.001,mode==='menu',options)
  requestAnimationFrame(frame)
}
try {
  draw=await renderer(view,mesh)
  screen('menu')
  $('deploy').disabled=false
  requestAnimationFrame(frame)
} catch(error) {
  $('error').textContent=error.message
  $('error').hidden=false
  console.error(error)
}
