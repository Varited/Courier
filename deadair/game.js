import { unit, sub } from './mesh.js'

export const clamp = (n,low,high) => Math.min(high,Math.max(low,n))
export function forward(yaw,pitch) {
  return [Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch)]
}

// Parametric slab test shared by weapon hits, impact effects and guard vision.
export function intersect(p,d,box) {
  let near=0, far=Infinity
  for(let i=0;i<3;i++) {
    if(Math.abs(d[i])<1e-8) {
      if(p[i]<box[i] || p[i]>box[i+3]) return Infinity
    } else {
      const a=(box[i]-p[i])/d[i], b=(box[i+3]-p[i])/d[i]
      near=Math.max(near,Math.min(a,b))
      far=Math.min(far,Math.max(a,b))
      if(near>far) return Infinity
    }
  }
  return near
}

const reloadTime=1.65
const within = (box,x,z,r) => x>box[0]-r && x<box[3]+r && z>box[2]-r && z<box[5]+r

export class Game {
  x=0; y=0; z=16; yaw=0; pitch=0; height=1.59
  time=0; health=100; ammo=30; shots=0; hits=0; result=null
  aim=0; stride=0; motion=0; roll=0; kick=0; hurt=0; cooldown=0; loading=0
  lagX=0; lagY=0
  sparks=[]; impacts=[]; sprint=false; lastStep=0
  constructor(level,sound) {
    this.sound=sound
    this.level=level
    this.blocks=[...level.walls,...level.rails]
    this.cover=[...level.walls,...level.stairs]
    this.enemies=[
      [-.51,0,4.6,1], [3.4,0,-5,1.8], [-5.1,0,-11,2.3],
      [1.1,3.8,-19.55,3.1], [-7.6,3.8,-10.5,1.55], [1.2,0,-17,2.4]
    ].map(([x,y,z,range],i)=>({
      x,y,z,base:x,range,yaw:0,walk:i,moving:false,health:100,hit:0,death:0,flash:0,
      delay:1.45+i*.12,burst:0,time:0
    }))
  }
  get eye() { return [this.x,this.y+this.height,this.z] }
  get remaining() { return this.enemies.filter(a=>a.health>0).length }
  get reloadPose() { return this.loading ? 1-this.loading/reloadTime : 0 }

  look(dx,dy) {
    this.yaw+=dx
    this.pitch=clamp(this.pitch-dy,-1.44,1.44)
    this.lagX=clamp(this.lagX-dx*.11,-.042,.042)
    this.lagY=clamp(this.lagY+dy*.09,-.03,.03)
  }

  move(dx,dz) {
    const attempt=(x,z)=>{
      const r=.28
      if(this.blocks.some(b=>b[4]>this.y+.24 && b[1]<this.y+1.72 && within(b,x,z,r))) return
      let y=0
      for(const b of this.level.stairs) {
        if(within(b,x,z,.001)) y=Math.max(y,b[4])
      }
      if(this.y>3.55) for(const b of this.level.walls) {
        if(Math.abs(b[4]-3.8)<.001 && within(b,x,z,.001)) y=3.8
      }
      if(Math.abs(y-this.y)>.25) return
      this.height+=this.y-y
      this.y=y; this.x=x; this.z=z
    }
    if(dx) attempt(this.x+dx,this.z)
    if(dz) attempt(this.x,this.z+dz)
  }

  obstruction(p,d) {
    let distance=Infinity
    for(const b of this.cover) distance=Math.min(distance,intersect(p,d,b))
    if(d[1]<0) distance=Math.min(distance,-p[1]/d[1])
    return distance
  }

  reload() {
    if(!this.loading && this.ammo<30 && !this.result) {
      this.loading=reloadTime
      this.sound?.reload()
    }
  }

  shoot() {
    if(this.cooldown || this.loading || this.result) return
    if(!this.ammo) return this.reload()
    this.shots++; this.ammo--; this.cooldown=.115
    this.sound?.shot(0)
    const p=this.eye, d=forward(this.yaw,this.pitch)
    let distance=this.obstruction(p,d), target=null, damage=0
    for(const a of this.enemies) {
      if(!a.health) continue
      for(const [w,lo,hi,power] of [[.18,1.43,1.83,100],[.32,.72,1.43,55],[.24,0,.72,35]]) {
        const t=intersect(p,d,[a.x-w,a.y+lo,a.z-w,a.x+w,a.y+hi,a.z+w])
        if(t<distance) { target=a; damage=power; distance=t }
      }
    }
    if(target) {
      target.health=Math.max(0,target.health-damage)
      target.hit=1
      target.delay=Math.max(.33,target.delay)
      this.hits++
      this.sound?.hit(!target.health)
    } else if(distance<60) {
      const point=p.map((v,i)=>v+d[i]*(distance-.015))
      this.impacts.push(point)
      if(this.impacts.length>60) this.impacts.shift()
      for(let i=0;i<9;i++) this.sparks.push({
        point:[...point],v:d.map(v=>Math.random()*2-1-v*1.2),life:Math.random()*.24
      })
    }
    this.pitch=Math.min(1.46,this.pitch+.009+this.kick*.013)
    this.yaw+=(Math.random()-.5)*.012
    this.kick=1
  }

  updateGuard(a,dt) {
    a.time=this.time
    a.hit=Math.max(0,a.hit-dt*5)
    a.flash=Math.max(0,a.flash-dt*12)
    if(!a.health) {
      a.death=Math.min(1,a.death+dt*1.9)
      return
    }
    const origin=[a.x,a.y+1.5,a.z]
    const delta=sub(this.eye,origin), dist=Math.hypot(...delta)
    a.yaw=Math.atan2(delta[0],delta[2])
    const visible=dist<24 && this.obstruction(origin,unit(delta))>=dist
    if(!visible) {
      a.moving=false
      a.delay=Math.max(.68,a.delay)
      return
    }
    a.delay-=dt
    const dx=Math.sin(this.time*.94+a.base)*a.range+a.base-a.x
    const x=a.x+clamp(dx,-dt*.92,dt*.92)
    a.moving=Math.abs(dx)>.025 && !this.blocks.some(b=>b[4]>a.y+.2 && b[1]<a.y+1.8 && within(b,x,a.z,.34))
    if(a.moving) { a.x=x; a.walk+=dt*7 }
    if(a.delay>0) return
    a.delay=++a.burst%3===0?2.45:.21
    a.flash=1
    this.sound?.shot(dist)
    if(Math.random()<clamp(.78-dist*.025-this.motion*.16,.14,.78)) {
      this.health=Math.max(0,this.health-9)
      this.hurt=1
      this.sound?.hurt()
    }
  }

  tick(dt,input) {
    if(this.result) return
    this.time+=dt
    this.cooldown=Math.max(0,this.cooldown-dt)
    if(this.loading) {
      this.loading=Math.max(0,this.loading-dt)
      if(!this.loading) this.ammo=30
    }
    this.pitch-=this.kick*.042*dt
    this.kick*=Math.exp(-dt*16)
    this.lagX*=Math.exp(-dt*9)
    this.lagY*=Math.exp(-dt*9)
    this.hurt=Math.max(0,this.hurt-dt*1.45)
    const side=input.side||0, front=input.front||0
    const len=Math.max(1,Math.hypot(side,front))
    this.sprint=!!(input.sprint && front>0 && !input.aim && !input.fire)
    const speed=(this.sprint?5.5:input.aim?1.65:3.25)*dt/len
    const s=Math.sin(this.yaw), c=Math.cos(this.yaw)
    const {x,z}=this
    this.move((side*c+front*s)*speed,(side*s-front*c)*speed)
    const travel=Math.hypot(x-this.x,z-this.z)
    this.stride+=travel*3.95
    this.motion+=((travel>0?1:0)-this.motion)*(1-Math.exp(-dt*12))
    this.height+=(1.59-this.height)*(1-Math.exp(-dt*18))
    this.roll+=(-side*.044-this.roll)*(1-Math.exp(-dt*9))
    this.aim+=((input.aim&&!this.loading?1:0)-this.aim)*(1-Math.exp(-dt*19))
    if(this.stride-this.lastStep>Math.PI) {
      this.lastStep=this.stride
      this.sound?.step(this.sprint)
    }
    if(input.fire) this.shoot()
    for(const a of this.enemies) this.updateGuard(a,dt)
    this.sparks=this.sparks.filter(spark=>{
      spark.v[1]-=dt*7
      spark.point=spark.point.map((v,i)=>v+spark.v[i]*dt)
      return (spark.life-=dt)>0
    })
    if(!this.health) this.result='lost'
    else if(!this.remaining && Math.abs(this.x)<1.65 && this.z<-20 && this.y===0) this.result='win'
    if(this.result) this.sound?.end(this.result==='win')
  }
}
