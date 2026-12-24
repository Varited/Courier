import * as shaders from './shaders.js'
import { Mesh, cross } from './mesh.js'
import { forward } from './game.js'
import { weapon } from './weapon.js'
import { guard } from './actors.js'

function program(gl,vs,fs) {
  const id=gl.createProgram()
  for(const [type,source] of [[gl.VERTEX_SHADER,vs],[gl.FRAGMENT_SHADER,fs]]) {
    const shader=gl.createShader(type)
    gl.shaderSource(shader,source)
    gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(id,shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(id)
  if(!gl.getProgramParameter(id,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(id))
  const uniforms={}
  for(let i=0;i<gl.getProgramParameter(id,gl.ACTIVE_UNIFORMS);i++) {
    const {name}=gl.getActiveUniform(id,i)
    uniforms[name]=gl.getUniformLocation(id,name)
  }
  return {id,...uniforms}
}

function load(url) {
  const image=new Image()
  image.src=`./art/${url}.jpg`
  return image.decode().then(()=>image)
}

function decals() {
  return ['17','RIFT','VOID','EXIT   ↑','↑ ↑   K-17'].map((text,i)=>{
    const canvas=document.createElement('canvas')
    canvas.width=768; canvas.height=256
    const ctx=canvas.getContext('2d')
    ctx.fillStyle=ctx.strokeStyle='white'
    ctx.textAlign='center'; ctx.textBaseline='middle'
    if(i===1||i===2) {
      ctx.lineCap='round'; ctx.lineJoin='round'
      ctx.transform(1,-.09,-.42,1,119,29)
      ctx.lineWidth=13
      ctx.font='italic 196px Anton'
      ctx.strokeText(text,319,140)
      ctx.beginPath()
      ctx.moveTo(63,218); ctx.quadraticCurveTo(380,174,658,216)
      ctx.lineTo(421,236); ctx.stroke()
      ctx.lineWidth=4
      for(let j=0;j<23;j++) {
        const x=148+(j*137)%335
        ctx.beginPath(); ctx.moveTo(x,193); ctx.lineTo(x+17,215+j%6*8); ctx.stroke()
      }
      ctx.lineWidth=8
      ctx.beginPath()
      ctx.moveTo(520,88); ctx.lineTo(530,5); ctx.lineTo(567,54)
      ctx.lineTo(608,7); ctx.lineTo(631,58); ctx.lineTo(693,15); ctx.lineTo(653,100)
      ctx.closePath(); ctx.stroke()
    } else {
      ctx.scale(i===0?2.4:1,1)
      ctx.font=`${i===0?232:160}px Anton`
      ctx.fillText(text,i===0?160:384,144)
    }
    return canvas
  })
}

// The camera matrix maps local +X, +Y and +Z (back) to world directions.
function basis(yaw,pitch,roll) {
  const back=forward(yaw,pitch).map(v=>-v)
  const right=[Math.cos(yaw),0,Math.sin(yaw)], up=cross(back,right)
  const s=Math.sin(roll), c=Math.cos(roll)
  return [...right.map((v,i)=>c*v+s*up[i]), ...up.map((v,i)=>c*v-s*right[i]), ...back]
}

// Two floor plans side by side, at 20 texels per metre. Accumulate broad
// penumbrae and tight contact shadows once rather than per-fragment per prop.
function floorAO({walls,stairs}) {
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=960
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='white'
  ctx.fillRect(0,0,960,960)
  ctx.fillStyle='#202322'
  for(const y of [0,3.8]) {
    for(const [x,low,z,x2,high,z2] of [...walls,...stairs]) {
      if(low>y+.05 || high<y+.15) continue
      for(const radius of [3,13,31]) {
        ctx.shadowColor='#0009'
        ctx.shadowBlur=radius
        ctx.fillRect((x+12)*20+(y?480:0),(z+24)*20,(x2-x)*20,(z2-z)*20)
      }
    }
  }
  return canvas
}

export async function renderer(canvas,level,collision) {
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false})
  if(!gl) throw Error('WebGL 2 is unavailable. Enable hardware acceleration or try another browser.')
  const scene=program(gl,shaders.sceneVS,shaders.sceneFS)
  const sky=program(gl,shaders.screenVS,shaders.skyFS)
  const camera=program(gl,shaders.screenVS,shaders.cameraFS)
  const shadow=program(gl,shaders.shadowVS,shaders.shadowFS)
  const maps=['grit','floor','plaster','mint','cement','tiles','steel','wood']
  const [horizon,materials]=await Promise.all([
    load('horizon'),Promise.all(maps.map(load)),document.fonts.load('100px Anton')
  ])
  const tex=gl.TEXTURE_2D, array=gl.TEXTURE_2D_ARRAY
  function texture(unit,target=tex) {
    gl.activeTexture(gl.TEXTURE0+unit)
    const id=gl.createTexture()
    gl.bindTexture(target,id)
    return id
  }
  function mipmaps(target) {
    gl.generateMipmap(target)
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
    const ext=gl.getExtension('EXT_texture_filter_anisotropic')
    if(ext) gl.texParameterf(target,ext.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT)))
  }
  texture(0)
  gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,horizon)
  mipmaps(tex)
  texture(6)
  gl.texImage2D(tex,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,floorAO(collision))
  mipmaps(tex)
  for(const [unit,images] of [[1,materials],[2,decals()]]) {
    texture(unit,array)
    const {width,height}=images[0]
    gl.texStorage3D(array,1+Math.floor(Math.log2(Math.max(width,height))),gl.RGBA8,width,height,images.length)
    images.forEach((img,i)=>gl.texSubImage3D(array,0,0,0,i,width,height,1,gl.RGBA,gl.UNSIGNED_BYTE,img))
    mipmaps(array)
  }
  function attachment(unit,depth,w,h,filter) {
    const id=texture(unit)
    gl.texImage2D(tex,0,depth?gl.DEPTH_COMPONENT24:gl.RGBA8,w,h,0,
      depth?gl.DEPTH_COMPONENT:gl.RGBA,depth?gl.UNSIGNED_INT:gl.UNSIGNED_BYTE,null)
    gl.texParameteri(tex,gl.TEXTURE_MIN_FILTER,filter)
    gl.texParameteri(tex,gl.TEXTURE_MAG_FILTER,filter)
    gl.texParameteri(tex,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE)
    gl.texParameteri(tex,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,depth?gl.DEPTH_ATTACHMENT:gl.COLOR_ATTACHMENT0,tex,id,0)
    return id
  }
  function geometry(data) {
    const vao=gl.createVertexArray(), buffer=gl.createBuffer()
    gl.bindVertexArray(vao)
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
    if(data) gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW)
    let offset=0
    for(const [i,size] of [3,3,3,1,2].entries()) {
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i,size,gl.FLOAT,false,48,offset)
      offset+=size*4
    }
    let count=data?data.length/12:0
    return (mesh)=>{
      gl.bindVertexArray(vao)
      if(mesh) {
        gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
        gl.bufferData(gl.ARRAY_BUFFER,mesh.data,gl.STREAM_DRAW)
        count=mesh.offset/12
      }
      gl.drawArrays(gl.TRIANGLES,0,count)
    }
  }
  const drawLevel=geometry(level.data), drawDynamic=geometry(), dynamic=new Mesh()
  function shadowPass(unit,size) {
    const atlas=gl.createFramebuffer()
    gl.bindFramebuffer(gl.FRAMEBUFFER,atlas)
    gl.drawBuffers([gl.NONE])
    gl.readBuffer(gl.NONE)
    attachment(unit,true,size,size,gl.LINEAR)
    gl.texParameteri(tex,gl.TEXTURE_COMPARE_MODE,gl.COMPARE_REF_TO_TEXTURE)
    gl.texParameteri(tex,gl.TEXTURE_COMPARE_FUNC,gl.LEQUAL)
    return draw=>{
      gl.bindFramebuffer(gl.FRAMEBUFFER,atlas)
      gl.viewport(0,0,size,size)
      gl.useProgram(shadow.id)
      gl.enable(gl.DEPTH_TEST)
      gl.clear(gl.DEPTH_BUFFER_BIT)
      draw()
    }
  }
  shadowPass(3,Math.min(3072,gl.getParameter(gl.MAX_TEXTURE_SIZE)))(drawLevel)
  const movingPass=shadowPass(7,1536)
  const feet=new Float32Array(18)
  const frame=gl.createFramebuffer()
  let targets=[], width=0, height=0
  function resize(scale) {
    const ratio=Math.min(devicePixelRatio,1920/canvas.clientWidth,1200/canvas.clientHeight)*scale
    const w=Math.max(1,Math.round(canvas.clientWidth*ratio)), h=Math.max(1,Math.round(canvas.clientHeight*ratio))
    if(w===width&&h===height) return
    canvas.width=width=w; canvas.height=height=h
    targets.forEach(t=>gl.deleteTexture(t))
    targets=[attachment(4,false,w,h,gl.LINEAR),attachment(5,true,w,h,gl.NEAREST)]
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Unable to allocate camera buffers.')
  }
  const view=(p,cam,lens)=>{
    gl.useProgram(p.id)
    gl.uniformMatrix3fv(p.camera,false,cam)
    gl.uniform2f(p.lens,lens*height/width,lens)
  }
  return (game,time,menu,options)=>{
    dynamic.offset=0
    feet.fill(100)
    game.enemies.forEach((a,i)=>{
      guard(dynamic,a)
      feet.set([a.x,a.y,a.z],i*3)
    })
    movingPass(()=>drawDynamic(dynamic))
    gl.bindFramebuffer(gl.FRAMEBUFFER,frame)
    resize(options.scale)
    gl.viewport(0,0,width,height)
    const {aim,motion,stride,kick}=game
    const breath=Math.sin(time*1.68)
    const shake=options.motion*(1-.8*aim)
    const cam=basis(game.yaw+(menu?-.158:0),game.pitch+(menu?-.081:0)+kick*.023,
      (menu?-.046:0)+shake*(game.roll+game.lagX*.95+motion*Math.sin(stride)*.025+breath*.004))
    const eye=game.eye
    eye[1]+=shake*(motion*Math.sin(2*stride)*.042+breath*.006)
    if(menu) eye[0]=.65
    const lens=1/Math.tan((70-23*aim+game.motion*(game.sprint?4:0))*Math.PI/360)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.disable(gl.DEPTH_TEST)
    gl.bindVertexArray(null)
    view(sky,cam,lens)
    gl.uniform1i(sky.horizon,0)
    gl.drawArrays(gl.TRIANGLES,0,3)
    gl.enable(gl.DEPTH_TEST)
    gl.depthRange(.2,1)
    view(scene,cam,lens)
    gl.uniform3fv(scene.eye,eye)
    gl.uniform1i(scene.maps,1); gl.uniform1i(scene.labels,2); gl.uniform1i(scene.sunlight,3)
    gl.uniform1i(scene.grounding,6); gl.uniform1i(scene.movingShadow,7)
    gl.uniform3fv(scene['boots[0]'],feet)
    gl.uniform1f(scene.flash,Math.max(0,kick*2-1))
    gl.uniform1i(scene.hands,0)
    drawLevel()
    drawDynamic()
    dynamic.offset=0
    for(const p of game.impacts) dynamic.box(...p,.045,.045,.045,0x1d1914)
    for(const s of game.sparks) dynamic.box(...s.point,.018,.018,.018,0xffac4d,8)
    if(dynamic.offset) drawDynamic(dynamic)
    // Reserve a depth interval for the view model so it can't clip through walls.
    gl.depthRange(0,.2)
    gl.uniform1i(scene.hands,1)
    gl.uniform2f(scene.sway,(1-aim)*shake*(game.lagX+.017*motion*Math.sin(stride)+breath*.002),
      (1-aim)*(shake*(game.lagY+.012*motion*Math.sin(2*stride)+breath*.004)-(game.sprint?.054:0)))
    dynamic.offset=0
    weapon(dynamic,{aim,kick,reload:game.reloadPose,time})
    drawDynamic(dynamic)
    gl.depthRange(0,1)
    gl.bindVertexArray(null)
    gl.disable(gl.DEPTH_TEST)
    gl.bindFramebuffer(gl.FRAMEBUFFER,null)
    gl.useProgram(camera.id)
    gl.uniform1i(camera.image,4); gl.uniform1i(camera.depth,5)
    gl.uniform2f(camera.px,1/width,1/height)
    gl.uniform1f(camera.time,time)
    gl.uniform1f(camera.damage,game.hurt)
    gl.uniform1f(camera.warp,.034*(1-aim*.65))
    gl.uniform1f(camera.grain,options.grain?.057:0)
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
}
