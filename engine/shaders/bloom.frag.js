export default /* glsl */ `
uniform sampler2D source;
uniform vec2 direction;
uniform bool prefilter;
in vec2 st;
out vec4 color;
vec3 tap(float off){
    vec3 v=texture(source,st+direction*off).rgb;
    float peak=max(max(v.r,v.g),v.b);
    return prefilter?min(v,vec3(24.))*smoothstep(.53,2.15,peak):v;
}
void main(){
    vec3 sum=tap(0.)*.227027;
    sum+=(tap(1.384615)+tap(-1.384615))*.316216;
    sum+=(tap(3.230769)+tap(-3.230769))*.070270;
    color=vec4(sum,1.);
}
`
