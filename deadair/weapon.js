// All dimensions are millimetres in a frame centred on the optic's sight line.
// The bore runs towards -Z; +Z is the shoulder end of the receiver.
const polymer = 0, metal = 6, cloth = 7, light = 8;
const black = 0x15181a, rubber = 0x222528, parkerized = 0x353b3e;
const alloy = 0x444a4b, edge = 0x656967, steel = 0x858682, recess = 0x0e1113;
const olive = 0x666347, suede = 0x494a36, webbing = 0x383c30, pad = 0x2c3028;
const { sin, cos, PI } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const blend = (a, b, t) => a.map((x, i) => mix(x, b[i], t));
const offset = (a, b, k = 1) => a.map((x, i) => x + b[i] * k);
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const unit = a => {
  const length = Math.hypot(...a);
  return a.map(x => x / length);
};
function smooth(t, start, end) {
  t = Math.max(0, Math.min(1, (t - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

export function weapon(mesh, pose) {
  const { aim = 0, reload = 0, kick = 0, time = 0 } = pose;
  const phase = (a, b) => smooth(reload, a, b);
  const tilt = phase(0, .26) - phase(.7, 1);
  const reach = phase(.01, .23) - phase(.75, .99);
  const pull = phase(.23, .445) - phase(.5, .74);
  const ads = aim * (1 - tilt);
  const seat = phase(.68, .735) - phase(.735, .81);
  const pitch = .181 * (1 - ads) - .148 * tilt + .076 * kick + .034 * seat;
  const yaw = .368 * (1 - ads) + .139 * tilt + .009 * kick;
  const roll = -.071 * (1 - ads) - .744 * tilt - .11 * pull + .028 * kick;
  const origin = [
    182 * (1 - ads) - 91 * tilt + 3 * kick,
    -104 * (1 - ads) + 126 * tilt + 10 * kick + 7 * seat,
    -389 + 96 * ads - 30 * tilt + 18 * kick,
  ];
  const sx = sin(pitch), cx = cos(pitch), sy = sin(yaw), cy = cos(yaw);
  const sz = sin(roll), cz = cos(roll);
  const X = [cy*cz, cy*sz, -sy];
  const Y = [sx*sy*cz-cx*sz, sx*sy*sz+cx*cz, sx*cy];
  const Z = [cx*sy*cz+sx*sz, cx*sy*sz-sx*cz, cx*cy];
  function point(x, y, z) {
    return [
      .001 * (origin[0] + X[0]*x + Y[0]*y + Z[0]*z),
      .001 * (origin[1] + X[1]*x + Y[1]*y + Z[1]*z),
      .001 * (origin[2] + X[2]*x + Y[2]*y + Z[2]*z),
    ];
  }
  function local(p) {
    const d = offset(p, origin, -1);
    return [dot(d, X), dot(d, Y), dot(d, Z)];
  }
  function box(x, y, z, w, h, d, color, mat = metal, rx = 0) {
    mesh.box(...point(x, y, z), w*.001, h*.001, d*.001, color, mat, rx + pitch, yaw, roll);
  }
  function tube(a, b, r, s, color, mat = metal, sides = 10) {
    mesh.tube(point(...a), point(...b), r*.001, s*.001, color, mat, sides);
  }
  function quad(a, b, c, d, color, mat = metal) {
    mesh.tri(a, b, c, color, mat);
    mesh.tri(a, c, d, color, mat);
  }
  // A section is CCW viewed from the end of a loft. Reuse its vertices across
  // adjacent facets, including the bevels of the hollow sight hood.
  function bridge(a, b, color, mat = metal) {
    for (let i = 0; i < a.length; ++i) {
      const j = (i+1) % a.length;
      quad(a[i], a[j], b[j], b[i], color, mat);
    }
  }
  function cap(ring, reverse, color, mat) {
    for (let i = 2; i < ring.length; ++i) {
      mesh.tri(ring[0], ring[reverse ? i : i-1], ring[reverse ? i-1 : i], color, mat);
    }
  }
  function solid(sections, color, mat = metal) {
    cap(sections[0], true, color, mat);
    for (let i = 1; i < sections.length; ++i) bridge(sections[i-1], sections[i], color, mat);
    cap(sections[sections.length-1], false, color, mat);
  }
  function bevel(x, y, z, w, h, d, r, color, mat = metal) {
    const a = w/2, b = h/2;
    const profile = [[-a,-b+r], [-a+r,-b], [a-r,-b], [a,-b+r],
      [a,b-r], [a-r,b], [-a+r,b], [-a,b-r]];
    solid([z-d/2, z+d/2].map(v => profile.map(([u,t]) => point(x+u,y+t,v))), color, mat);
  }
  // Flush stamped features, in a plane normal to the left side of the gun.
  function stamp(x, y, z, h, d, color, mat = metal) {
    quad(point(x,y-h/2,z-d/2), point(x,y-h/2,z+d/2),
      point(x,y+h/2,z+d/2), point(x,y+h/2,z-d/2), color, mat);
  }
  function screw(x, y, z, r) {
    tube([x,y,z], [x-1.3,y,z], r, r*.9, edge, metal, 8);
    tube([x-1.31,y,z], [x-1.5,y,z], r*.58, r*.54, recess, metal, 6);
  }

  // Forged upper, lower, magwell, dust seams, captive pins and selector.
  bevel(0,-68,-23, 44,47,236, 9,parkerized);
  bevel(0,-86,-19, 47,15,224, 4,alloy);
  bevel(0,-101,-10, 43,22,194, 4,parkerized);
  bevel(0,-113,-67, 46,36,80, 5,parkerized);
  bevel(0,-131,-67, 49,8,83, 3,alloy);
  box(-22.4,-68,-42, 2,13,139, black);
  stamp(-23.5,-68,-43,9,133,recess);
  stamp(-23.6,-72,-45,1,127,edge);
  bevel(-25,-68,10, 9,11,32, 3,alloy);
  bevel(-34,-68,18, 16,12,14, 3,rubber,polymer);
  for (let i = 0; i < 4; i++) stamp(-42.1,-68,13+i*3,6,1,black);
  stamp(-22.1,-78,-45,1,137,edge);
  stamp(-23.6,-87,-23,1.2,200,black);
  for (const z of [-91, -9, 66]) screw(-22,-99,z,4.3);
  tube([-22,-99,34], [-26,-99,34], 6,5,black);
  box(-27,-100,42, 4,6,22,alloy,metal,.17);
  stamp(-27.1,-98,32,1,5,0xca9f82);
  stamp(-23.7,-110,-66,10,41,black);
  for (let i = 0; i < 19; ++i) stamp(-23.9,-110,-84+i*2,6, i%3 === 0 ? 1.35 : .65, steel);
  // Skeleton trigger bow, grip and cheek rest.
  box(0,-126,17, 16,4,72,black,polymer);
  box(0,-119,-23, 16,18,5,black,polymer);
  box(0,-117,10, 6,13,4,alloy,metal,-.3);
  box(0,-154,64, 34,100,45,rubber,polymer,-.28);
  box(0,-199,77, 36,12,47,black,polymer,-.28);
  bevel(0,-71,100, 47,53,17, 7,black);
  tube([0,-70,108],[0,-70,238],17,17,parkerized);
  bevel(0,-73,185, 51,48,111, 11,rubber,polymer);
  bevel(0,-75,188, 53,39,93, 9,0x303335,polymer);
  bevel(0,-100,214, 40,89,61, 8,rubber,polymer);
  bevel(0,-106,251, 44,115,18, 6,black,polymer);
  stamp(-26.6,-74,191,2,84,black);
  for (let i = 0; i < 5; ++i) stamp(-26.6,-81,156+i*8,5,4,black);
  bevel(0,-55,185, 34,17,99, 6,0x2c2e2f,polymer);
  for (let i = 0; i < 9; i++) box(0,-46.5,143+i*9,22,1.5,4,0x1f2325,polymer);
  // Index grooves and roll pins in the exposed stock hinge.
  bevel(0,-49,101, 39,11,16, 4,parkerized);
  for (const side of [-1,1]) {
    tube([side*12,-44,101],[side*12,-42,101],4,3.5,black,metal,8);
    tube([side*12,-42,101],[side*12,-41.8,101],2,2,edge,metal,6);
    box(side*13,-53,118, 4,6,19,rubber,polymer);
  }
  for (let i = 0; i < 4; i++) box(0,-43.4,95+i*4,11,1,1.6,black);

  // Free-floated, faceted handguard. Insets have a recessed floor and a
  // highlight on the lower lip so they stay legible even end-on.
  bevel(0,-69,-265, 48,52,255, 10,0x383e40);
  bevel(0,-69,-147, 51,55,31, 11,alloy);
  for (const y of [-61,-78]) screw(-25.6,y,-148,4);
  for (let i = 0; i < 7; ++i) {
    const z = -181 - 31*i;
    stamp(-24.1,-71,z,11,25,edge);
    stamp(-24.25,-70.6,z,10,24,recess);
    stamp(-24.1,-58,z,4,21,black);
    for (const side of [-1,1]) {
      const lip = (a,b) => point(side*(19.12+a),-47.88-a,z+side*b);
      quad(lip(-2,-10),lip(-2,10),lip(2,10),lip(2,-10),recess);
      quad(lip(2,-10),lip(2,10),lip(2.5,10),lip(2.5,-10),edge);
    }
  }
  // Continuous dovetail and individually machined transverse rail teeth.
  bevel(0,-43,-150, 18,8,479, 2,black);
  for (let i = 0; i < 46; ++i) {
    const z = 85-i*10.2;
    if (z > -63 && z < 38) continue;
    bevel(0,-39,z, 24,6,5.8, 2.5, i%4 ? alloy : 0x4e5456);
    if (i%3 === 0) box(-5,-35.92,z+2.4,11,.2,.6,steel);
  }
  // Low folded back-up sights, clear of the optic's line of sight.
  for (const z of [64,-368]) {
    bevel(0,-32,z, 30,12,37, 4,black);
    tube([-17,-27,z+5],[17,-27,z+5],5,5,alloy);
    screw(-17,-27,z+5,3);
    for (const side of [-1,1]) box(10*side,-24,z-5,5,7,23,parkerized);
    box(0,-25,z-12, 12,6,5,alloy);
    for (let i = 0; i < 5; ++i) box(-4+i*2,-26,z+5,1,9.2,10.3,rubber);
  }
  bevel(0,-32,82, 25,10,7, 2,alloy);
  bevel(0,-32,86, 22,7,2, 2,black);
  for (let i = 0; i < 7; i++) box(-9+3*i,-32,87,1.1,5,1,parkerized);
  for (const side of [-1,1]) box(10*side,-24,72,3,1.4,2,0xb7ad8a);
  // Barrel shoulder, gas block and ported muzzle device.
  function barrel(z0, z1, r, end, color) {
    tube([0,-68,z0],[0,-68,z1], r,end,color,metal,14);
  }
  barrel(-391,-404,17,15,black);
  barrel(-403,-459,10,10,alloy);
  barrel(-447,-458,14,14,black);
  barrel(-458,-466,14,16,edge);
  barrel(-466,-509,16,16,parkerized);
  for (let i = 0; i < 3; ++i) {
    box(-15.3,-68,-475-i*12, 2,10,7,recess);
    box(0,-52.8,-475-i*12, 10,2,7,recess);
  }

  // Enclosed reflex optic: real hollow aperture, sloping shoulders, recessed
  // lens bezel and a thin, rubbed bare-metal rim on its rear edge.
  bevel(0,-32,-10, 54,12,96, 4,black);
  bevel(0,-25,-10, 58,12,85, 4,parkerized);
  bevel(0,-20,-40, 48,15,46, 5,rubber,polymer);
  for (const z of [-37,17]) screw(-29,-26,z,5.5);
  function hood(w,h,z) {
    const outline = [[-1,-.53],[-.8,-.8],[.8,-.8],[1,-.53],[1,.51],
      [.95,.73],[.79,.91],[.56,1],[-.56,1],[-.79,.91],[-.95,.73],[-1,.51]];
    return outline.map(([a,b]) => point(a*w,b*h,z));
  }
  const shell = [
    [30,29,-21],[33,32,-18],[33,32,24],[32,31,26],[30,29,26],
    [29,28,24],[28,27,19],[26,25,19],[25,24,16],[25,24,-18],
    [26,25,-21],[30,29,-21],
  ].map(args => hood(...args));
  const finish = [black,parkerized,edge,alloy,black,rubber,0x555d5b,0x304347,black,alloy,black];
  for (let i = 0; i < finish.length; i++) bridge(shell[i],shell[i+1],finish[i]);
  // Irregular chips along the rim. These stay in model space, including in
  // recoil, so the tiny specular edges don't shimmer between frames.
  const back = shell[3], inside = shell[4];
  for (let i = 3; i < 12; i++) {
    const j = (i+1)%12;
    const start = .14+.11*sin(i*29), end = start+.28+.17*sin(i*41);
    const onEdge = (t,w) => {
      const p = blend(blend(back[i],back[j],t),blend(inside[i],inside[j],t),w);
      return offset(p,Z,.00008);
    };
    mesh.tri(onEdge(start,0),onEdge(end,0),onEdge(start+.07,.31),steel,metal);
    mesh.tri(onEdge(.78,.78),onEdge(.93,.95),onEdge(.79,.99),edge,metal);
  }
  for (const side of [-1,1]) {
    tube([side*25,-20,30],[side*25,-20,32],2.4,2.1,edge,metal,8);
    tube([side*25,-20,32],[side*25,-20,32.1],1.2,1.2,recess,metal,6);
    for (let i = 0; i < 3; i++) {
      box(side*31,-9+i*3,26.1,1.6,.7,.3,black);
    }
  }
  bevel(0,-22,25, 56,11,12, 3,black);
  bevel(0,-21,31, 39,7,3, 2,rubber,polymer);
  for (const side of [-1,1]) {
    box(side*10,-21,33, 13,5,2,alloy,polymer);
    box(side*10,-21,34.1, 5,.9,.3,0xbebfb3);
  }
  box(10,-21,34.1,.9,4,.3,0xbebfb3);
  // Windage drum, knurled battery cap, witness marks and serial plate.
  tube([-32,0,4],[-39,0,4],12,12,black,metal,16);
  tube([-39,0,4],[-41,0,4],11,10,alloy,metal,16);
  tube([-41,0,4],[-41.2,0,4],7,7,parkerized,metal,12);
  stamp(-41.4,0,4,1.6,11,recess);
  for (let i = 0; i < 14; ++i) {
    const a = i*PI/7;
    box(-36,12*cos(a),4+12*sin(a),5.6,1,1.8,alloy,metal,a);
  }
  stamp(-33.2,14,4,2,1.8,0xd8d3be);
  stamp(-29.2,-25,-11,6,29,0x999c91);
  stamp(-29.4,-25,-10,4,23,black);
  for (let i = 0; i < 6; ++i) stamp(-29.6,-25,-19+3*i,2,1.4,0xbbbcae);

  // The reflex image is collimated. It only comes into view when the eye
  // enters the eye box, and stays on the bore line as the gun kicks.
  if (ads > .88) {
    const z = -24;
    const x = -9 * (1-ads), y = 13 * (1-ads);
    tube([x,y,z],[x,y,z+.5],.87,.87,0xff1506,light,12);
    tube([x,y,z+.51],[x,y,z+.65],.38,.38,0xff6232,light,8);
    const mark = (r,a) => point(x+r*cos(a), y+r*sin(a), z);
    for (let i = 0; i < 32; ++i) {
      if (i%8 === 0) continue;
      const a = (i-.5)*PI/16, b = a+PI/16;
      quad(mark(5.2,a),mark(5.7,a),mark(5.7,b),mark(5.2,b),0xff1706,light);
    }
    for (let i = 0; i < 4; i++) {
      const a = i*PI/2;
      quad(mark(5.5,a-.055),mark(8,a-.04),mark(8,a+.04),mark(5.5,a+.055),0xff1706,light);
    }
  }

  // Rock the magazine clear, drop below the frame, then drive it home.
  const magAngle = .065 + .24 * pull;
  const magY = -124 - 273 * pull + 4 * seat;
  const magZ = -67 + 37 * pull;
  function mag(x,y,z,w,h,d,color) {
    box(x,magY+y*cos(magAngle)-z*sin(magAngle),magZ+y*sin(magAngle)+z*cos(magAngle),
      w,h,d,color,polymer,magAngle);
  }
  mag(0,-49,0, 32,130,65,rubber);
  mag(0,9,0, 33,12,66,parkerized);
  mag(0,-111,0, 36,10,70,black);
  for (const x of [-16,16]) {
    for (const z of [-26,-10,10,26]) mag(x,-57,z, 2,91,4,parkerized);
    for (let i = 0; i < 4; i++) mag(x,-39-i*19,0, 3,4,62,parkerized);
  }

  // Soft goods use elliptical sections instead of circular cylinders. Tilted,
  // irregular ridges break up the silhouette of the bunched jacket fabric.
  function fabric(a,b,sections,sides,axis,wrinkle = 0) {
    const dir = unit(offset(b,a,-1));
    const v = unit(cross(dir,axis)), u = cross(v,dir);
    let prev, prevNormals;
    for (let i = 0; i < sections.length; ++i) {
      const [t,w,h,color,mat = cloth] = sections[i];
      const center = blend(a,b,t);
      const ring = [], normals = [];
      for (let j = 0; j < sides; j++) {
        const angle = j*2*PI/sides;
        const wave = wrinkle * sin(3*angle+1.7*i);
        const r = 1 + .068 * wave;
        const x = w*cos(angle)*r, y = h*sin(angle)*r;
        const z = 3*wave + wrinkle*5*cos(angle+2.1*i);
        ring.push(point(center[0]+u[0]*x+v[0]*y+dir[0]*z,
          center[1]+u[1]*x+v[1]*y+dir[1]*z, center[2]+u[2]*x+v[2]*y+dir[2]*z));
        const normal = unit(offset(offset([0,0,0],u,cos(angle)/w),v,sin(angle)/h));
        normals.push(X.map((n,k)=>n*normal[0]+Y[k]*normal[1]+Z[k]*normal[2]));
      }
      if (!prev) cap(ring,true,color,mat);
      else for (let j=0;j<sides;j++) {
        const k=(j+1)%sides;
        mesh.vertex(prev[j],prevNormals[j],color,mat);
        mesh.vertex(prev[k],prevNormals[k],color,mat);
        mesh.vertex(ring[k],normals[k],color,mat);
        mesh.vertex(ring[k],normals[k],color,mat);
        mesh.vertex(ring[j],normals[j],color,mat);
        mesh.vertex(prev[j],prevNormals[j],color,mat);
      }
      if (i === sections.length-1) cap(ring,false,color,mat);
      prev = ring;
      prevNormals = normals;
    }
  }
  const right = [1,0,0], up = [0,1,0];
  function arm(wrist, elbow) {
    fabric(wrist,elbow,[
      [-.06,25,29,suede],[.04,33,37,olive],[.06,35,38,pad],[.08,34,38,webbing],
      [.14,35,39,suede],[.15,36,40,pad],[.17,34,38,webbing],[.2,33,37,webbing],
    ],10,right);
    const dir = unit(offset(elbow,wrist,-1));
    const face = unit(cross(dir,right)), across = cross(face,dir);
    const strap = blend(wrist,elbow,.11);
    const tab = (x,y,z) => offset(offset(offset(strap,across,x),dir,y),face,z);
    fabric(tab(-14,0,34),tab(14,0,34),[
      [0,9,3,pad],[.1,12,4,webbing],[.92,12,4,webbing],[1,9,3,pad],
    ],8,dir);
    for (let i = -2; i <= 2; i++) {
      tube(tab(i*4,-7,38),tab(i*4,7,38),.95,.95,pad,polymer,5);
    }
    const fold = 0x484b3f, shadow = 0x30352e, jacket = 0x404339;
    fabric(wrist,elbow,[
      [.16,35,39,shadow],[.2,45,47,jacket],[.24,46,50,fold],[.27,39,43,shadow],
      [.31,44,49,jacket],[.34,52,53,fold],[.39,49,54,jacket],[.42,43,46,shadow],
      [.47,54,58,jacket],[.51,57,60,fold],[.55,48,51,shadow],[.62,54,59,jacket],
      [.68,60,60,fold],[.72,51,54,shadow],[.78,59,62,jacket],[1,62,66,jacket],
    ],24,right,1);
  }
  // Support hand, pivoting from a high thumb-over-bore grip to the magwell.
  const grip = blend([-2,-67,-273],[0,magY-60,magZ-3],reach);
  const angle = reach * (1.48+magAngle);
  grip[0] -= 39 * sin(PI*reach);
  grip[1] -= 52 * sin(PI*reach);
  function hand(x,y,z) {
    return [grip[0]+x,grip[1]+y*cos(angle)-z*sin(angle),grip[2]+y*sin(angle)+z*cos(angle)];
  }
  const wrist = hand(-61,-62,43);
  arm(wrist,local([-81-40*ads-58*tilt,-342,-227]));
  fabric(wrist,hand(-32,-9,-37),[
    [0,26,32,suede],[.27,29,38,olive],[.58,25,38,olive],[.89,19,29,suede],[1,13,16,pad],
  ],10,right);
  // Reinforced glove back with piping, inset rubber guard and raised grip ribs.
  fabric(hand(-81,-45,26),hand(-55,-14,-24),[
    [0,4,17,pad],[.12,8,22,webbing],[.81,7,21,suede],[1,3,14,webbing],
  ],8,right);
  for (let i = 0; i < 4; i++) {
    const x = -84+5*i, y = -40+6*i, z = 18-10*i;
    tube(hand(x,y-13,z-8),hand(x,y+11,z+8),3.5,3.5,pad,polymer,6);
  }
  // Thumb saddle and its stitched, darker tip.
  fabric(hand(-56,-22,19),hand(-27,25,-38),[
    [0,21,22,suede],[.35,19,20,olive],[.62,15,16,olive],[.68,14,15,webbing],
    [.9,13,14,suede],[1,9,9,pad],
  ],9,right);
  fabric(hand(-28,23,-36),hand(-10,30,-65),[
    [0,12,13,suede],[.44,13,13,olive],[.82,11,12,suede],[1,7,7,pad],
  ],8,up);
  for (let i = 0; i < 4; i++) {
    const z = -32+20*i, y = -30-i;
    fabric(hand(-43,y+6,z),hand(20-i*2,y-3,z),[
      [0,9,11,olive],[.25,10,12,suede],[.54,10,11,olive],[.62,9,10,pad],
      [.87,10,11,suede],[1,9,9,webbing],
    ],7,up);
    tube(hand(18-i*2,y-4,z),hand(29-i*2,-5-3*i,z),10,8,suede,cloth,7);
  }
  // Firing hand remains on the pistol grip while the support hand moves.
  const heel = [51,-174,106];
  arm(heel,local([245,-340,-170]));
  fabric(heel,[29,-120,39],[
    [0,30,34,suede],[.26,31,37,olive],[.67,29,39,olive],[1,19,24,suede],
  ],10,right);
  for (let i = 0; i < 3; i++) {
    const y = -138-18*i, z = 31+5*i;
    fabric([25,y,z],[-28,y-3,z+11],[
      [0,10,11,suede],[.4,10,13,olive],[.75,9,13,suede],[1,8,10,pad],
    ],7,up);
    tube([-25,y-3,z+7],[-24,y-4,z+32],10,8,webbing,cloth,7);
  }
  tube([33,-121,42],[14,-119,4],10,8,suede,cloth,8);
  fabric([17,-125,95],[-34,-115,39],[
    [0,17,19,suede],[.46,17,19,olive],[.74,14,16,suede],[1,10,11,pad],
  ],9,up);
  tube([-34,-115,40],[-32,-111,16],12,9,olive,cloth,8);

  if (kick > .56) {
    const k = (kick-.56)/.44;
    const length = 80 + 79*k + 17*sin(time*190);
    tube([0,-68,-509],[0,-68,-509-length],17*k,1,0xffdc80,light,8);
    for (let i = 0; i < 7; ++i) {
      const a = 2*PI*i/7 + time*36;
      const r = (48+19*sin(17*i+time*97))*k;
      const tip = point(r*cos(a),-68+r*sin(a),-524-length*(.32+.18*cos(i*7)));
      const base = b => point(11*cos(b),-68+11*sin(b),-507);
      mesh.tri(base(a-.93),base(a+.93),tip,0xff9a39,light);
      mesh.tri(base(a-.44),tip,point(0,-68,-554),0xffedaa,light);
    }
  }
}
