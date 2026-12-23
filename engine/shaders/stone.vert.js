import skinning from './skinning.glsl.js'

export default /* glsl */ `
in vec4 pigment;
in vec2 lm;
#ifdef HAS_SPIN
in vec4 spin;
uniform float time;
uniform vec3 spinCenter;
#endif
#ifndef DEPTH_ONLY
#ifdef OBJECT_DETAIL
in vec3 restPosition;
out vec3 detailPosition;
#endif
#ifdef HAS_BEVEL
in vec2 edge;
#endif
out vec2 atlasUV,dimensions;
out vec3 localP,localN,P,N,mat;
#endif
#if !defined(DEPTH_ONLY) || defined(HAS_CUTOUT)
flat out float materialCode;
out vec2 coord;
#endif
${skinning}
#if defined(RIGID_PALETTE) && !defined(RECEIVER_PATCH)
uniform highp sampler2D rigidMatrices;
void movePart(inout vec3 p,inout vec3 n){
    int width=textureSize(rigidMatrices,0).x;
    int i=int(-lm.y-3.)*4;
    ivec2 at=ivec2(i%width,i/width);
    mat4 m=mat4(texelFetch(rigidMatrices,at,0),
        texelFetchOffset(rigidMatrices,at,0,ivec2(1,0)),
        texelFetchOffset(rigidMatrices,at,0,ivec2(2,0)),
        texelFetchOffset(rigidMatrices,at,0,ivec2(3,0)));
    vec4 point=m*vec4(p,1.);
    p=point.xyz/point.w;
    n=mat3(m)*n;
    if(dot(n,n)>0.)n=normalize(n);
}
#endif
void main(){
#ifdef BLENDED_SURFACE
#ifdef BLEND_PASS
    if(!(BLENDED_SURFACE)){
#else
    if(BLENDED_SURFACE){
#endif
        gl_Position=vec4(2.,2.,2.,1.);
        return;
    }
#endif
#ifdef HAS_TINTED_GLASS
#ifdef GLASS_PASS
    if(materialOf(pigment.w)!=MAT_TINTEDGLASS){
#else
    if(materialOf(pigment.w)==MAT_TINTEDGLASS){
#endif
        gl_Position=vec4(2.,2.,2.,1.);
        return;
    }
#endif
#ifdef DEPTH_ONLY
    vec3 P,N;
#endif
    P=position;
    N=normal;
#if defined(RIGID_PALETTE) && !defined(RECEIVER_PATCH)
    if(lm.y< -2.5)movePart(P,N);
#endif
#ifndef DEPTH_ONLY
#ifdef OBJECT_DETAIL
    detailPosition=restPosition;
#endif
    localP=P;
    localN=N;
    mat=pigment.rgb;
    atlasUV=lm;
#ifdef HAS_BEVEL
    dimensions=edge;
#else
    dimensions=vec2(0.);
#endif
#endif
#if !defined(DEPTH_ONLY) || defined(HAS_CUTOUT)
    materialCode=pigment.w;
    coord=uv;
#endif
#ifdef BONE_PALETTE
    if(gl_VertexID>=skinStart)skin(gl_VertexID-skinStart,P,N);
#endif
#ifdef HAS_SPIN
    if(spin.w!=0.){
        float t=spin.w*time;
        float c=cos(t),s=sin(t);
        vec3 a=spin.xyz,p=P-spinCenter;
        P=spinCenter+p*c+cross(a,p)*s+a*dot(a,p)*(1.-c);
        N=N*c+cross(a,N)*s+a*dot(a,N)*(1.-c);
    }
#endif
#ifdef HAS_WATER
    if(pigment.w>5.5&&pigment.w<6.5&&P.y<.06)P.y+=surface(P.xz);
#endif
#ifdef SECTION_TRANSFORM
    if(!transformSection(P,N,pigment.w)){
        gl_Position=vec4(2.,2.,2.,1.);
        return;
    }
#endif
    gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}
`
