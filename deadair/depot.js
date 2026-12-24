// K-17 transit depot. Structural boxes also supply movement and sight blockers.
export function depot(mesh) {
  const walls = [], rails = [], stairs = []
  const box = mesh.box.bind(mesh), pipe = mesh.tube.bind(mesh)
  let seed = 108
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const white=0xfff9ec, steel=0x544d41, black=0x252826, mint=0xb9e9df
  function solid(x,y,z,w,h,d,color,mat=4,collection=walls) {
    box(x,y,z,w,h,d,color,mat)
    collection.push([x-w/2,y-h/2,z-d/2,x+w/2,y+h/2,z+d/2])
  }
  function sign(id,x,y,z,w,h,angle=0,color=0xffffff) {
    const at=(i,j)=>[x+i*w*.5*Math.cos(angle),y+j*h*.5,z-i*w*.5*Math.sin(angle)]
    mesh.quad(at(-1,-1),at(1,-1),at(1,1),at(-1,1),color,10+id)
  }
  function bench(x,z,facing) {
    for(const i of [-.74,.74]) {
      box(x,.22,z+i,.47,.43,.05,steel,6)
      box(x-facing*.225,.62,z+i,.045,.78,.05,steel,6)
    }
    for(let i=0;i<3;i++) {
      box(x+(i-1)*.165,.46,z,.15,.045,1.96,0xd8a773,9)
      box(x-facing*.195,.64+i*.15,z,.051,.135,1.96,0xe7b780,9)
    }
    walls.push([x-.23,0,z-1,x+.23,1,z+1])
  }
  function crate(x,y,z,size=1.2) {
    solid(x,y+size*.5,z,size,size,size,0xd4b58b,9)
    for(const s of [-1,1]) {
      const t=s*(size/2-.06)
      for(const v of [-1,1]) {
        box(x+t,y+size*.5,z+v*.5*size,.098,size,.05,0xfce5b8,9)
        box(x,y+size*.5+t,z+v*.5*size,size,.098,.07,0xfce5b8,9)
        box(x+v*.5*size,y+size*.5+t,z,.061,.098,size,0xfce5b8,9)
        box(x+v*.5*size,y+size*.5,z+t,.05,size,.098,0xfce5b8,9)
      }
      box(x+s*size*.27,y+size*.5,z,.032,size+.018,size+.016,steel,6)
    }
    sign(4,x,y+size*.52,z+size*.5+.012,size*.41,.24)
  }
  function rail(x,z,len,alongZ=false) {
    const piece=(u,y,w,h,d,color)=>box(x+(alongZ?0:u),y,z+(alongZ?u:0),alongZ?d:w,h,alongZ?w:d,color,6)
    piece(0,4.84,len,.084,.095,0x983e2c)
    piece(0,3.94,len,.048,.049,black)
    const count=Math.ceil(len/.21)
    for(let i=0;i<=count;i++) {
      const w=i%6?.024:.051
      piece(len*(i/count-.5),4.32,w,1.03,w,black)
    }
    const w=alongZ?.1:len, d=alongZ?len:.1
    rails.push([x-w/2,3.76,z-d/2,x+w/2,4.85,z+d/2])
  }
  // Glazed pedestrian bridge, downpipes, individual mullions and rebates.
  box(0,-.16,9.5,5,.32,19,white,1)
  box(0,4.13,9.5,5,.26,19,0xe3d9c6,4)
  solid(0,2,19.15,5,4,.3,white,2)
  box(0,1.33,18.98,2.5,2.66,.08,0x4d655c,6)
  for(const s of [-1,1]) {
    const x=s*2.4
    solid(x,.51,9.5,.24,1.02,19,mint,3)
    solid(x,3.81,9.5,.28,.38,19,white,2)
    walls.push([x-.06,1,0,x+.06,3.75,19])
    box(x-s*.06,1.055,9.5,.45,.088,19,0xdad2bc,4)
    box(x-s*.13,.07,9.5,.07,.14,19,0x595449,6)
    for(const y of [1.15,3.09,3.58]) box(x,y,9.5,.11,.078,19,steel,6)
    for(let i=0;i<=16;i++) {
      const z=i*19/16
      box(x,2.36,z,.132,2.58,.074,0x786f60,6)
      box(x-s*.071,2.36,z,.02,2.58,.032,0xb4afa3,6)
      if(i%4===0) {
        box(x,2.23,z,.42,3.54,.31,white,2)
        box(x,.52,z,.43,1.04,.32,mint,3)
        box(x-s*.135,3.84,z,.57,.3,.39,white,4)
      }
    }
    for(let i=0;i<3;i++) {
      const X=s*(1.55+i*.19)
      pipe([X,3.8,0],[X,3.8,19],.049,.049,i===0?0x944d32:steel,6)
      for(let z=1;z<19;z+=3) pipe([X,3.8,z],[X,3.8,z+.09],.065,.065,black,6)
    }
    for(let z=1;z<19;z+=3) {
      box(s*1.75,3.72,z,.8,.045,.07,steel,6)
      box(s*1.42,3.86,z,.025,.28,.025,steel,6)
    }
    for(let i=0;i<4;i++) {
      sign((i+(s>0?1:0))%2+1,s*2.27,.55,2.3+i*4.75,3.65,.79,-s*Math.PI/2,i%2?0x28282a:0x944232)
    }
  }
  for(let z=2.38;z<19;z+=4.75) {
    box(0,3.93,z,.42,.14,1.55,steel,6)
    for (const x of [-.1,.1]) box(x,3.84,z,.063,.056,1.42,0xdcdacb,0)
  }
  bench(-1.85,9,1)
  crate(1.5,0,3.4,1.14)
  crate(1.53,1.16,3.43,.84)
  // Adjacent factory block beyond the west windows, with recessed dark panes.
  box(-12,-.6,7,3,13,40,0xafa391,4)
  for(let i=-1;i<3;i++) {
    const h=i*3.75-1
    box(-10.35,h,7,.56,.25,40,white,4)
    for(let z=-11;z<27;z+=3) {
      box(-10.4,h+1.93,z,.26,2.26,2.52,0x2e3939,6)
      box(-10.21,h+.76,z,.48,.12,2.74,white,4)
      for(const u of [-1.24,-.42,.42,1.24]) box(-10.22,h+1.92,z+u,.13,2.31,.063,0xaca797,6)
      box(-10.21,h+2.48,z,.11,.068,2.5,0xaca797,6)
      box(-10.22,h+1.81,z+1.49,.42,3.75,.29,white,4)
    }
  }
  // Central hall and doors.
  box(0,-.15,-11,20,.3,22,white,5)
  solid(0,1.45,-22,20,2.9,.3,white,2)
  solid(0,5.5,-22,20,5.2,.3,white,2)
  box(0,.67,-21.83,20,1.34,.09,mint,3)
  for(const s of [-1,1]) {
    solid(s*6.17,2,0,7.66,4,.3,white,2)
    box(s*6.17,.64,-.16,7.66,1.28,.06,mint,3)
    box(s*.76,1.37,-21.72,1.5,2.74,.17,0x325b50,6)
    box(s*.76,1.74,-21.61,.86,.6,.06,0x192620,0)
    box(s*.15,1.18,-21.58,.043,.44,.082,white,6)
    for(const y of [0,3.8]) {
      solid(s*10,y+.64,-11,.35,1.28,22,mint,3)
      solid(s*10,y+3.56,-11,.38,.88,22,white,2)
      box(s*9.93,y+1.3,-11,.55,.1,22,white,4)
      walls.push([s*10-.13,y,-22,s*10+.13,y+4,0])
      for(let z=0;z>=-22;z--) box(s*10,y+2.2,z,.14,2,.083,steel,6)
      box(s*10,y+2.78,-11,.13,.067,22,steel,6)
    }
    for(const z of [-3,-8,-13,-18.9]) {
      const x=s*6.45
      solid(x,4,z,.55,8,.55,white,2)
      for(const y of [0,3.8]) {
        box(x,y+.65,z,.57,1.3,.57,mint,3)
        box(x,y+3.47,z,.91,.34,.91,white,4)
      }
      sign(0,x,2.23,z+.283,.49,.61,0,0x333932)
      box(s*9.9,4,z,.41,8,.54,white,2)
    }
    // Galleries along the sides; leave the eastern stairwell open.
    const deck=(x,z,w,d)=>solid(x,3.64,z,w,.32,d,white,4)
    if(s<0) deck(-8.12,-11,3.76,15.6)
    else {
      deck(8.12,-15.9,3.76,5.8)
      deck(9.62,-8.1,.76,9.8)
      rail(9.23,-8.1,9.8,true)
    }
    rail(s*6.23,-11,15.6,true)
    box(s*6.33,3.48,-11,.36,.47,15.6,white,4)
    box(s*8.3,7.94,-11,3.4,.25,22,white,4)
    bench(s*9.39,-16,-s)
    sign(2,s*4.6,2.22,-21.83,4.6,1.6,0,0x9d2f22)
  }
  solid(0,5.94,0,20,4.28,.32,white,2)
  for(const z of [-1.6,-20.4]) {
    solid(0,3.64,z,20,.32,3.2,white,4)
    box(0,7.94,z,20,.25,3.2,white,4)
    rail(0,z>-10?-3.2:-18.8,12.5)
    box(0,3.46,z>-10?-3.15:-18.85,12.7,.39,.33,white,4)
  }
  sign(0,0,5.9,-21.83,4,2.35,0,0x384d4a)
  sign(1,-4.9,5.45,-.17,5,2,Math.PI,0x202321)
  box(0,3,-21.66,1.39,.36,.14,0x126e50,8)
  sign(3,0,3,-21.57,1.31,.32)
  // Steel truss skylight.
  for(let z=-3;z>=-19;z-=2) {
    box(0,7.84,z,13.5,.15,.13,steel,6)
    for(const s of [-1,1]) {
      pipe([s*6.7,7.88,z],[0,9.17,z],.095,.095,steel,6,6)
      for(let i=0;i<6;i++) {
        const u=i*1.1, h=9.17-u*.194
        pipe([s*u,i%2?h:7.84,z],[s*(u+1.1),i%2?7.84:h-.21,z],.042,.042,steel,6,5)
      }
    }
  }
  for(let i=-6;i<=6;i++) box(i*1.1,9.17-Math.abs(i)*.212,-11,.072,.074,16,steel,6)
  for(let i=0;i<20;i++) {
    const y=(i+1)*.19
    solid(8,y/2,-5.2-i*.4,2.4,y,.4,white,4,stairs)
    box(8,y,-5.025-i*.4,2.4,.01,.049,steel,6)
  }
  for(const x of [6.83,9.16]) {
    pipe([x,1,-5],[x,4.8,-13],.042,.042,0x923928,6)
    for(let i=0;i<=20;i+=2) box(x,.53+i*.19,-5-i*.4,.04,1.06,.04,black,6)
    rails.push([x-.04,0,-13,x+.04,4.8,-5])
  }
  for(const [x,z] of [[-3,-6],[2.8,-11],[-4.4,-16],[5,-17]]) {
    crate(x,0,z,1.36)
    crate(x+1.48,0,z+.17,1.25)
    if(x<0) crate(x,1.38,z,1.08)
  }
  // Scattered plaster, paper and splintered trim. Bias accumulation to edges.
  for(let i=0;i<920;i++) {
    const bridge=i<460
    const x=(rand()<.5?-1:1)*(bridge?2.12*(1-rand()**3):rand()*9.5)
    const z=bridge?rand()*19:-rand()*21.6, size=.017+rand()**4*.14
    if(i%17===0) box(x,.008,z,.21,.004,.28,0xd5cbb4,4,0,rand()*6)
    else mesh.tri([x,.006,z],[x+size,.008,z+size*rand()],[x+size*.35,rand()*.034,z-size*.61],i%3?0x767160:0xbbb7a9,4)
  }
  return {walls,rails,stairs}
}
