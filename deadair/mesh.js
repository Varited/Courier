// Right handed metres. Interleaved position, normal, sRGB tint, material, UV.
export const unit = ([x,y,z]) => {
  const k = Math.hypot(x,y,z) || 1
  return [x/k,y/k,z/k]
}
export const cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
export const sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]]

export class Mesh {
  buffer = new Float32Array(65536)
  offset = 0
  get data() { return this.buffer.subarray(0,this.offset) }

  vertex(p,n,color,material,uv) {
    const i = this.offset
    if (i + 12 > this.buffer.length) {
      const bigger = new Float32Array(this.buffer.length * 2)
      bigger.set(this.buffer)
      this.buffer = bigger
    }
    const b = this.buffer
    b[i]=p[0]; b[i+1]=p[1]; b[i+2]=p[2]
    b[i+3]=n[0]; b[i+4]=n[1]; b[i+5]=n[2]
    b[i+6]=(color>>16&255)/255; b[i+7]=(color>>8&255)/255; b[i+8]=(color&255)/255
    b[i+9]=material; b[i+10]=uv?.[0]??0; b[i+11]=uv?.[1]??0
    this.offset += 12
  }

  tri(a,b,c,color,material=0,u,v,w) {
    const n = unit(cross(sub(b,a),sub(c,a)))
    this.vertex(a,n,color,material,u)
    this.vertex(b,n,color,material,v)
    this.vertex(c,n,color,material,w)
  }

  quad(a,b,c,d,color,material=0) {
    this.tri(a,b,c,color,material,[0,1],[1,1],[1,0])
    this.tri(c,d,a,color,material,[1,0],[0,0],[0,1])
  }

  box(x,y,z,w,h,d,color,material=0,rx=0,ry=0,rz=0) {
    const a=Math.cos(rx), b=Math.sin(rx), c=Math.cos(ry), s=Math.sin(ry)
    const e=Math.cos(rz), f=Math.sin(rz)
    const p=[]
    for(let i=0;i<8;i++) {
      const X=i&1?w/2:-w/2, Y=i&2?h/2:-h/2, Z=i&4?d/2:-d/2
      const vy=a*Y-b*Z, vz=b*Y+a*Z, vx=c*X+s*vz
      p.push([x+vx*e-vy*f,y+vx*f+vy*e,z+vz*c-X*s])
    }
    const face=(i,j,k,l)=>this.quad(p[i],p[j],p[k],p[l],color,material)
    face(4,5,7,6); face(1,0,2,3); face(5,1,3,7)
    face(0,4,6,2); face(6,7,3,2); face(0,1,5,4)
  }

  tube(a,b,r1,r2,color,material=0,sides=12) {
    const axis=unit(sub(b,a))
    const u=unit(cross(axis,Math.abs(axis[1])>.95?[1,0,0]:[0,1,0]))
    const v=cross(axis,u)
    let prevA,prevB
    for(let i=0;i<=sides;i++) {
      const t=i*2*Math.PI/sides, c=Math.cos(t), s=Math.sin(t)
      const x=u[0]*c+v[0]*s, y=u[1]*c+v[1]*s, z=u[2]*c+v[2]*s
      const A=[a[0]+x*r1,a[1]+y*r1,a[2]+z*r1]
      const B=[b[0]+x*r2,b[1]+y*r2,b[2]+z*r2]
      if(i) {
        this.quad(prevA,A,B,prevB,color,material)
        this.tri(a,A,prevA,color,material)
        this.tri(b,prevB,B,color,material)
      }
      prevA=A; prevB=B
    }
  }
}
