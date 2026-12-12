precision highp sampler2DShadow;
precision highp sampler3D;
uniform sampler2DShadow shadowAtlas;
uniform mat4 lightMatrix;
uniform vec3 sun, sunlight, core, gridLo, gridHi;
uniform sampler3D grid;
uniform float bounce, time;
const vec3 skyTint=vec3(.40,.95,1.55);
const vec3 bulb=vec3(3.8,1.41,.325);
const float PI=3.14159265;

float hash(vec2 p){
    vec3 a=fract(p.xyx*vec3(.1031,.1030,.0973));
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
}
float noise(vec2 p){
    vec2 i=floor(p),f=fract(p);
    f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}
vec3 decodeGI(vec4 v){
    return v.a*skyTint+bounce*4.*v.rgb*v.rgb;
}
vec4 probe(vec3 p){
    vec3 size=vec3(textureSize(grid,0));
    return texture(grid,((p-gridLo)/(gridHi-gridLo)*(size-1.)+.5)/size);
}
vec3 shadowUV(vec3 p){
    return (lightMatrix*vec4(p,1.)).xyz*.5+.5;
}
float visible(vec3 p,vec3 n){
    vec3 uv=shadowUV(p+.014*n);
    uv.z-=.00018;
    vec2 radius=vec2(2.9)/vec2(textureSize(shadowAtlas,0));
    float s=0.;
    vec2 v=vec2(.326,.11);
    for(int i=0;i<9;i++){
        s+=texture(shadowAtlas,uv+vec3(v*radius*sqrt(float(i)+1.),0.));
        v=mat2(-.7374,.67549,-.67549,-.7374)*v;
    }
    return s/9.;
}
