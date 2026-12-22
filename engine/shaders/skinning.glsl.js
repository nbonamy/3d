export default /* glsl */ `
#ifdef BONE_PALETTE
uniform int skinStart;
uniform highp sampler2D skinInfluences,skinMatrices;
mat4 joint(float index){
    int width=textureSize(skinMatrices,0).x;
    int i=int(index)*4;
    ivec2 at=ivec2(i%width,i/width);
    return mat4(texelFetch(skinMatrices,at,0),
        texelFetchOffset(skinMatrices,at,0,ivec2(1,0)),
        texelFetchOffset(skinMatrices,at,0,ivec2(2,0)),
        texelFetchOffset(skinMatrices,at,0,ivec2(3,0)));
}
void skin(int vertex,inout vec3 pos,inout vec3 norm){
    int width=textureSize(skinInfluences,0).x;
    int i=vertex*2;
    ivec2 at=ivec2(i%width,i/width);
    vec4 ids=texelFetch(skinInfluences,at,0);
    vec4 w=texelFetchOffset(skinInfluences,at,0,ivec2(1,0));
    mat4 m=joint(ids.x)*w.x;
    if(w.y>0.)m+=joint(ids.y)*w.y;
    if(w.z>0.)m+=joint(ids.z)*w.z;
    if(w.w>0.)m+=joint(ids.w)*w.w;
    pos=(m*vec4(position,1.)).xyz;
    // Cofactors apply the inverse transpose without dividing by a near-zero
    // determinant at a tightly folded joint.
    mat3 b=mat3(m);
    mat3 c=mat3(cross(b[1],b[2]),cross(b[2],b[0]),cross(b[0],b[1]));
    vec3 n=c*normal;
    if(dot(n,n)>1e-14)norm=normalize(n)*(dot(b[0],c[0])<0.?-1.:1.);
}
#endif
`
