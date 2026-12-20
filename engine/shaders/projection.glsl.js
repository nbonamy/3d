export default /* glsl */ `
// Project from the unperturbed surface. A fourth power narrows the blend
// around ridges without switching abruptly between texture coordinates.
vec3 projectionWeights(){
    vec3 w=N*N;
    w*=w;
    return w/max(dot(w,vec3(1.)),1.e-8);
}
vec3 triplanar(sampler2D image,vec3 p,vec3 w){
    return texture(image,p.zy).rgb*w.x+texture(image,p.xz).rgb*w.y+texture(image,p.xy).rgb*w.z;
}
float triplanarNoise(vec3 p,vec3 w){
    return dot(w,vec3(noise(p.zy),noise(p.xz),noise(p.xy)))-.5;
}
`
