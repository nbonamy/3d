export const noise = /* glsl */ `float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}`

export const sunMask = /* glsl */ `
#ifdef SUN_MASK
uniform sampler2D sunMaskMap;
uniform vec4 sunMaskBounds;
uniform float sunMaskStrength;
float sunVisibility(vec3 p){
    vec2 uv=(p.xz-sunMaskBounds.xy)*sunMaskBounds.zw;
    float light=texture(sunMaskMap,uv).r;
    if(any(greaterThan(abs(uv-.5),vec2(.5))))return 1.;
    return mix(1.,light,sunMaskStrength);
}
#else
#define sunVisibility(p) 1.
#endif
`

// A fixed rotated disk. Calculate the original spiral once, independent
// of fragment position and shadow map resolution.
let x = 0.326, y = 0.11
const disk = Array.from({ length: 9 }, (_, i) => {
  const scale = Math.sqrt(i + 1)
  const offset = `vec2(${(x * scale).toFixed(9)},${(y * scale).toFixed(9)})`
  ;[x, y] = [-0.7374 * x - 0.67549 * y, 0.67549 * x - 0.7374 * y]
  return offset
})

export default /* glsl */ `
precision highp sampler2DShadow;
precision highp sampler3D;
uniform sampler2DShadow shadowAtlas;
#ifdef SINGLE_SECONDARY_SHADOW
uniform int pass;
#endif
uniform mat4 lightMatrix;
uniform float shadowFade;
uniform vec3 sun, sunlight, core, gridLo, gridHi;
uniform sampler3D grid;
uniform float bounce, time;
uniform vec3 skyTint, bulb;
uniform float fogDensity, fogRange;
const float PI=3.14159265;
uniform vec2 clipRange;
float linearDepth(float depth){
    return clipRange.x*clipRange.y/(clipRange.y-depth*(clipRange.y-clipRange.x));
}

${noise}
${sunMask}
vec3 decodeGI(vec4 v){
#ifdef TINT_BOUNCE
    return skyTint*(v.a+bounce*4.*v.rgb*v.rgb);
#else
    return v.a*skyTint+bounce*4.*v.rgb*v.rgb;
#endif
}
vec4 probe(vec3 p){
    vec3 size=vec3(textureSize(grid,0));
    return texture(grid,((p-gridLo)/(gridHi-gridLo)*(size-1.)+.5)/size);
}
vec3 shadowUV(vec3 p){
    return (lightMatrix*vec4(p,1.)).xyz*.5+.5;
}
float shadowLight(vec3 p){
#ifdef NO_SHADOWS
    return 1.;
#else
    return texture(shadowAtlas,shadowUV(p));
#endif
}
float visible(vec3 p,vec3 n){
#ifdef NO_SHADOWS
    return sunVisibility(p);
#else
    vec3 uv=shadowUV(p+.014*n);
    uv.z-=.00018;
    float s=0.;
#ifdef SINGLE_SECONDARY_SHADOW
    if(pass!=0)s=texture(shadowAtlas,uv);
    else
#endif
    {
        const vec2 disk[9]=vec2[9](${disk.join(',')});
        vec2 radius=vec2(2.9)/vec2(textureSize(shadowAtlas,0));
        for(int i=0;i<9;i++)s+=texture(shadowAtlas,uv+vec3(disk[i]*radius,0.));
        s/=9.;
    }
    vec3 edge=abs(uv*2.-1.);
    float fade=smoothstep(.83,1.,max(max(edge.x,edge.y),edge.z));
    return sunVisibility(p)*mix(s,1.,fade*shadowFade);
#endif
}

uniform sampler2D skyMap;
vec2 skyUV(vec3 dir){
    float azimuth=dot(dir.xz,dir.xz)>.0000001?atan(dir.x,-dir.z):0.;
    return vec2(.5+azimuth/(2.*PI),asin(clamp(dir.y,0.,1.))*(2./PI));
}
vec4 skyField(vec3 dir){
    return textureLod(skyMap,skyUV(dir),0.);
}

// Sun shafts belong to the room. Beyond the probe bounds the atmosphere
// already accounts for the air between the observer and the sky.
vec2 fogInterval(vec3 origin,vec3 dir,float extent){
    vec3 inv=1./mix(vec3(.000001),dir,greaterThan(abs(dir),vec3(.000001)));
    vec3 a=(gridLo-origin)*inv, b=(gridHi-origin)*inv;
    vec3 lo=min(a,b),hi=max(a,b);
    float start=max(0.,max(lo.x,max(lo.y,lo.z)));
    float end=min(extent,min(hi.x,min(hi.y,hi.z)));
    return vec2(start,max(0.,end-start));
}
`
