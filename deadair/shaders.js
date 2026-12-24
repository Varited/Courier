// The same orthographic projection is used to bake and sample the sun atlas.
const daylight = `
const vec3 sun=normalize(vec3(.89,.82,-.49));
vec3 lightSpace(vec3 p) {
  vec3 right=normalize(cross(vec3(0,1,0),sun));
  vec3 up=cross(sun,right);
  p-=vec3(0,2,-2);
  return vec3(dot(p,right)/24.,dot(p,up)/19.,-dot(p,sun)/46.);
}`

export const shadowVS = `#version 300 es
layout(location=0) in vec3 position;
${daylight}
void main(){ gl_Position=vec4(lightSpace(position),1); }`
export const shadowFS = `#version 300 es
precision highp float;
void main(){}`

export const sceneVS = `#version 300 es
layout(location=0) in vec3 position;
layout(location=1) in vec3 normal;
layout(location=2) in vec3 tint;
layout(location=3) in float material;
layout(location=4) in vec2 uv;
uniform mat3 camera;
uniform vec3 eye;
uniform vec2 lens, sway;
uniform bool hands;
out vec3 world, N, color;
out vec2 tex;
flat out int mat;
void main(){
  vec3 p=hands?position+vec3(sway,0):transpose(camera)*(position-eye);
  world=hands?eye+camera*p:position;
  N=hands?camera*normal:normal;
  color=tint;
  mat=int(material+.5);
  tex=uv;
  // Perspective projection, near .01, infinite far plane.
  gl_Position=vec4(p.xy*lens,-p.z-.02,-p.z);
}`

export const sceneFS = `#version 300 es
precision highp float;
precision highp sampler2DArray;
precision highp sampler2DShadow;
in vec3 world, N, color;
in vec2 tex;
flat in int mat;
uniform sampler2DArray maps, labels;
uniform sampler2DShadow sunlight,movingShadow;
uniform sampler2D grounding;
uniform vec3 boots[6];
uniform vec3 eye;
uniform bool hands;
uniform float flash;
out vec4 frag;
${daylight}
float shadow(vec3 p,vec3 n){
  vec3 q=lightSpace(p+n*.012)*.5+.5;
  q.z-=.00014;
  vec2 o=vec2(.00031,.00016);
  float actor=texture(movingShadow,q-vec3(0,0,.0002));
  return actor*.25*(texture(sunlight,q+vec3(o,0))+texture(sunlight,q-vec3(o,0))+
              texture(sunlight,q+vec3(-o.y,o.x,0))+texture(sunlight,q+vec3(o.y,-o.x,0)));
}
void main(){
  vec3 n=normalize(N), v=eye-world;
  float dist=length(v);
  v/=dist;
  if(dot(n,v)<0.) n=-n;
  vec3 a=abs(n);
  vec2 uv=a.y>max(a.x,a.z)?world.xz:vec2(a.x>a.z?world.z:world.x,-world.y);
  vec3 base=color;
  float rough=.85;
  vec2 coord=uv*.26;
  int layer=mat;
  if(mat>=10) {
    vec4 label=texture(labels,vec3(tex,float(mat-10)));
    if(label.a<.4) discard;
    base*=label.rgb;
    layer=0;
  }
  if(mat==8) {
    frag=vec4(min(base*1.7,1.),1.);
    return;
  }
  if(mat==6) { coord=uv*(hands?7.5:.63); rough=.39; }
  if(mat==7||layer==0) { coord=uv*(mat==7?15.:4.); layer=0; rough=mat==7?.86:.54; }
  if(mat==9) { layer=7; coord=uv*.63; }
  if(mat==3) coord=uv*.46;
  if(mat==1 || mat==5) coord=uv*.24;
  float height=texture(maps,vec3(coord,float(layer))).r;
  float dirt=texture(maps,vec3(uv*.091,0)).r;
  float value=height;
  if(mat==0 || mat==7 || mat>=10) value=.84+.32*height;
  if(mat==6) value=hands?.74+.4*height:.37+.74*height;
  if(mat==9) value+=.14;
  if(mat==3) value+=.045;
  if(mat==5) { value+=.065; rough=.67; }
  if(mat==1) rough=.74;
  base*=value;
  if(!hands) base*=.81+.36*dirt;

  // Screen derivatives turn the scanned luminance relief into fine surface normals.
  vec3 dx=dFdx(world),dy=dFdy(world);
  vec3 r1=cross(dy,n),r2=cross(n,dx);
  float det=dot(dx,r1);
  float bump=hands?.00015:(mat==6?.002:.008);
  vec3 bumpN=normalize(max(abs(det),1e-10)*n-sign(det)*bump*(dFdx(height)*r1+dFdy(height)*r2));
  float light=shadow(world,n);
  float lambert=max(0.,dot(bumpN,sun));
  vec3 halfV=normalize(v+sun);
  float gloss=pow(max(0.,dot(bumpN,halfV)),mix(105.,6.,rough));
  float edge=pow(1.-max(0.,dot(v,bumpN)),3.);
  // Sky bounce, ground bounce and contact darkening below the mezzanine.
  float atrium=1.-smoothstep(-1.,1.,world.z);
  float open=smoothstep(0.,2.3,min(6.3-abs(world.x),min(-world.z-3.,18.9+world.z)));
  float sky=mix(.69+.17*abs(world.x)/2.4,.49+.58*max(open,smoothstep(3.,5.,world.y)),atrium);
  float floorY=world.y>3.79&&atrium>.5&&open<.5?3.8:0.;
  float contact=mix(.46,1.,smoothstep(0.,.48,abs(world.y-floorY))+a.y);
  if(world.y<.02 && world.z>0.) contact*=.55+.45*smoothstep(.04,.68,2.38-abs(world.x));
  if(world.y>3.9 && world.z>0.) contact*=.78;
  if(a.y>.99 && (abs(world.y)<.002||abs(world.y-3.8)<.002)){
    vec2 p=(world.xz+vec2(12,24))/vec2(24,48);
    contact*=texture(grounding,vec2(p.x*.5+step(3.,world.y)*.5,p.y)).r;
    for(int i=0;i<6;i++){
      vec3 d=boots[i]-world;
      contact*=1.-.7*exp(-8.*dot(d,d));
    }
  }
  vec3 bounce=vec3(.335,.397,.474)*sky*(.68+.34*bumpN.y)*min(contact,1.);
  bounce+=vec3(.046,.04,.033)*max(0.,-n.y);
  vec3 key=vec3(3.55,3.29,2.68)*light;
  vec3 lit=base*base*(bounce+key*lambert);
  lit+=key*gloss*(1.-rough)*(.036+.16*edge)*lambert;
  lit+=vec3(.11,.14,.18)*edge*(1.-rough)*sky;
  lit+=vec3(1.,.49,.13)*flash*min(1.,1.8/(.1+dist*dist))*(base+.01);
  float haze=1.-exp(-dist*.007);
  lit=mix(lit,vec3(.58,.63,.68),haze*haze+haze*.115);
  // Soft shoulder keeps detail in sunlit plaster.
  vec3 mapped=lit*(1.68*lit+.19)/(lit*(1.59*lit+.75)+.078);
  frag=vec4(sqrt(max(mapped,0.)),1);
}`

export const screenVS = `#version 300 es
out vec2 uv;
void main(){
  uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
  gl_Position=vec4(uv*2.-1.,1.,1.);
}`
export const skyFS = `#version 300 es
precision highp float;
uniform mat3 camera;
uniform vec2 lens;
uniform sampler2D horizon;
in vec2 uv;
out vec4 frag;
void main(){
  vec3 d=normalize(camera*vec3((2.*uv-1.)/lens,-1));
  vec3 env=texture(horizon,vec2(.42+atan(d.x,-d.z)/6.283185,.5-asin(d.y)/3.14159)).rgb;
  env=mix(env,vec3(dot(env,vec3(.3,.6,.1))),.39);
  frag=vec4(env*1.22+vec3(.12,.14,.16),1.);
}`

export const cameraFS = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D image;
uniform highp sampler2D depth;
uniform float time,damage,grain,warp;
uniform vec2 px;
out vec4 frag;
float noise(vec2 p){
  vec3 a=fract(p.xyx*.1031);
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
float rangeAt(vec2 p) {
  float z=texture(depth,p).r;
  return z<.21?.002/(.2-z):.008/max(.00001,1.-z);
}
void main(){
  vec2 q=uv*2.-1.;
  float r2=dot(q,q);
  vec2 p=.5+q*(.5+warp*(r2-2.));
  vec2 fringe=q*(.00028+.00076*r2);
  vec3 raw=texture(image,p).rgb;
  vec3 col=vec3(texture(image,p+fringe).r,raw.g,texture(image,p-fringe).b);
  float z=rangeAt(p);
  float occ=0.;
  vec3 glow=vec3(0);
  float seed=noise(gl_FragCoord.xy);
  vec2 ray=vec2(cos(seed*6.28),sin(seed*6.28));
  float radius=clamp(.22/z,.006,.069);
  for(int i=0;i<10;i++){
    float t=(float(i)+1.)*.1;
    vec2 delta=ray*vec2(px.x/px.y,1.)*t;
    float dz=z-rangeAt(p+delta*radius);
    occ+=smoothstep(.012,.065,dz)*(1.-smoothstep(.12,.85,dz));
    glow+=max(vec3(0),texture(image,p+delta*.045).rgb-.77);
    ray=mat2(-.737,.676,-.676,-.737)*ray;
  }
  col*=1.-occ*.055;
  col+=glow*.077;
  float luma=dot(col,vec3(.27,.64,.09));
  col=mix(vec3(luma),col,.76);
  col=col*1.09-.048;
  col+=vec3(-.011,.004,.012)*(1.-luma)+vec3(.018,.01,-.018)*luma;
  col*=1.-.24*r2-.18*smoothstep(1.1,2.,r2);
  col=mix(col,vec3(.48,.032,.006),damage*smoothstep(.05,1.7,r2)*.85);
  col+=(noise(gl_FragCoord.xy+fract(time)*107.)-.5)*grain;
  frag=vec4(col,1);
}`
