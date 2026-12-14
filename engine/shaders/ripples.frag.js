export default /* glsl */ `
// R holds surface displacement (metres), G holds velocity per step.
// A nine-point Laplacian keeps the wavefront circular along diagonals.
uniform sampler2D field,mask;
uniform vec4 bounds,impacts[8];
uniform int count;
in vec2 st;
out vec4 color;
float h(ivec2 p){return texelFetch(field,p,0).r;}
void main(){
    ivec2 p=ivec2(gl_FragCoord.xy);
    if(texelFetch(mask,p,0).r<.5){color=vec4(0.);return;}
    ivec2 x=ivec2(1,0),y=ivec2(0,1);
    vec2 state=texelFetch(field,p,0).rg;
    float axial=h(p+x)+h(p-x)+h(p+y)+h(p-y);
    float diagonal=h(p+x+y)+h(p-x+y)+h(p+x-y)+h(p-x-y);
    float lap=(4.*axial+diagonal-20.*state.x)/6.;
    float velocity=(state.y+.41*lap)*.988;
    float height=(state.x+velocity)*.999;
    vec2 world=bounds.xy+st*bounds.zw;
    for(int i=0;i<count;i++){
        vec2 d=(world-impacts[i].xy)/impacts[i].w;
        float r2=dot(d,d);
        height+=impacts[i].z*(1.-r2)*exp(-r2);
    }
    color=vec4(height,velocity,0.,1.);
}
`
