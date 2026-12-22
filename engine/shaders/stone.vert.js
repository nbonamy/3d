import skinning from './skinning.glsl.js'

export default /* glsl */ `
in vec4 pigment,spin;
#ifdef OBJECT_DETAIL
in vec3 restPosition;
out vec3 detailPosition;
#endif
uniform float time;
uniform vec3 spinCenter;
out vec3 localP,localN;
in vec2 lm,edge;
out vec3 P,N;
out vec3 mat;
flat out float materialCode;
out vec2 atlasUV,dimensions,coord;
${skinning}
void main(){
#if defined(HAS_TINTED_GLASS) && !defined(GLASS_PASS)
    if(materialOf(pigment.w)==MAT_TINTEDGLASS){
        gl_Position=vec4(2.,2.,2.,1.);
        return;
    }
#endif
#ifdef OBJECT_DETAIL
    detailPosition=restPosition;
#endif
    localP=position;
    localN=normal;
    P=position;
    N=normal;
#ifdef BONE_PALETTE
    if(gl_VertexID>=skinStart)skin(gl_VertexID-skinStart,P,N);
#endif
    if(spin.w!=0.){
        float t=spin.w*time;
        float c=cos(t),s=sin(t);
        vec3 a=spin.xyz,p=position-spinCenter;
        P=spinCenter+p*c+cross(a,p)*s+a*dot(a,p)*(1.-c);
        N=N*c+cross(a,N)*s+a*dot(a,N)*(1.-c);
    }
#ifdef HAS_WATER
    if(pigment.w>5.5&&pigment.w<6.5&&position.y<.06)P.y+=surface(P.xz);
#endif
    mat=pigment.rgb;
    materialCode=pigment.w;
    atlasUV=lm;
    dimensions=edge;
    coord=uv;
#ifdef SECTION_TRANSFORM
    if(!transformSection(P,N,pigment.w)){
        gl_Position=vec4(2.,2.,2.,1.);
        return;
    }
#endif
    gl_Position=projectionMatrix*viewMatrix*vec4(P,1.);
}
`
