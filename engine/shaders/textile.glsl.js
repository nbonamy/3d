export default /* glsl */ `
float weave(vec2 p){
    vec2 root=p*410.;
    float bands=cos(root.x)*cos(root.y);
    float grain=noise(root*.49);
    return mix(.94+.051*bands+.115*grain,1.,smoothstep(.45,3.,max(fwidth(root.x),fwidth(root.y))));
}
float stitch(float t,float width) {
    float spread=clamp(fwidth(t),.003,.2);
    return 1.-smoothstep(width-spread,width+spread,abs(fract(t+.5)-.5));
}
float square(vec2 v,vec2 extent){
    vec2 a=abs(v)-extent;
    return length(max(a,0.))+min(max(a.x,a.y),0.);
}
`
