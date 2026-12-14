export default /* glsl */ `
// Each bank stores four square-root encoded scalar responses. Solar banks
// precede switched circuits. Sample either a chart or a movable object's probe.
uniform highp sampler2DArray responseAtlas;
uniform highp sampler3D responseGrid;
uniform vec3 seasonKeys;
uniform vec4 sunWeights;
#if CIRCUITS > 0
uniform vec3 circuitColor[CIRCUITS];
#endif
vec4 response(int bank,vec2 uv,vec3 cell,bool volume){
    if(!volume)return texture(responseAtlas,vec3(uv,float(bank)));
    ivec3 tiles=textureSize(responseGrid,0)/textureSize(grid,0);
    ivec3 slot=ivec3(bank%tiles.x,(bank/tiles.x)%tiles.y,bank/(tiles.x*tiles.y));
    return texture(responseGrid,(cell+vec3(slot))/vec3(tiles));
}
vec3 indirectLight(vec3 p,vec2 uv){
    bool volume=uv.x<0.;
    vec3 size=vec3(textureSize(grid,0));
    vec3 cell=((p-gridLo)/(gridHi-gridLo)*(size-1.)+.5)/size;
    cell=clamp(cell,.5/size,1.-.5/size);
    vec3 ambient=decodeGI(volume?texture(grid,cell):texture(lightmap,uv));
    vec3 extra=vec3(0.);
#if SUN_LAYERS > 0
    vec4 a=response(int(seasonKeys.x),uv,cell,volume);
    vec4 b=response(int(seasonKeys.y),uv,cell,volume);
    extra=sunlight*dot(4.*mix(a*a,b*b,seasonKeys.z),sunWeights);
#endif
#if CIRCUITS > 0
    for(int group=0;group<LIGHT_BANKS-SUN_LAYERS;group++){
        vec4 value=response(SUN_LAYERS+group,uv,cell,volume);
        vec4 energy=4.*value*value;
        for(int j=0;j<4;j++){
            int k=group*4+j;
            if(k<CIRCUITS)extra+=energy[j]*circuitPower[k]*circuitColor[k];
        }
    }
#endif
    return ambient+bounce*extra;
}
`
