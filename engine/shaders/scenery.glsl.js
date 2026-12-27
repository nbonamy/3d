export default /* glsl */ `
#ifndef SOLID_BATCH
vec3 sceneryLight(vec3 n, vec3 v, float kind){
    float range=distance(cameraPosition,P);
    vec3 albedo=mat.rgb;
    vec2 face=vec2(abs(n.x)>.5?P.z:P.x,P.y);
    float up=max(0.,n.y);
    float level=smoothstep(-3.,5.7,P.y);
    vec3 light=skyTint*(.17+.19*level+.24*up)+vec3(.003,.003,.004);
    float lit=smoothstep(.1,1.8,P.y+.146*P.x+1.7*sun.y);
    vec3 directSun=sunlight*sunVisibility(P);
    light+=directSun*max(0.,dot(n,sun))*(.13+.53*lit)*(.76+.24*level);
    if(kind==SCENERY_EVERGREEN || kind==SCENERY_DECIDUOUS){
        vec2 leafUV=P.xy+vec2(.36,.81)*P.z;
        float leaves=noise(leafUV*6.2)*.34+noise(leafUV*24.)*.43+noise(leafUV*77.)*.23;
        float density=kind==SCENERY_EVERGREEN?1.:leafCover;
        leaves+=.21*(noise(leafUV*2.41)-.5);
        if(leaves-.29*pow(1.-clamp(dot(n,v),0.,1.),2.)<.41+(1.-density))discard;
        light=skyTint*.32+directSun*(.38+.34*dot(n,sun));
        albedo*=.31+1.25*leaves;
    }
    if(kind==SCENERY_TIMBER) albedo*=.72+.41*noise(vec2(P.x*110.+P.z*49.,P.y*1.7));
    if(kind==SCENERY_PAVING){
        albedo*=.81+.24*noise(P.xz*.94)+.16*noise(P.xz*18.);
    }
    if(kind==SCENERY_BRICK && abs(n.y)<.5){
        float cornice=smoothstep(.967,1.,coord.y);
        light*=1.-.34*cornice;
        // Running bond. Filter the joints before they shrink below one pixel.
        vec2 tile=face/vec2(.222,.076);
        vec2 pixel=max(fwidth(tile),vec2(.001));
        tile.x+=.5*mod(floor(tile.y),2.);
        vec2 edge=.5-abs(fract(tile)-.5);
        vec2 clay=smoothstep(vec2(.029,.072)-.45*pixel,vec2(.029,.072)+.45*pixel,edge);
        float detail=1.-smoothstep(.32,1.18,pixel.y);
        float tone=hash(floor(tile))-.5;
        albedo*=.79+.29*noise(face*.53)+.12*noise(face*4.)+detail*.44*tone;
        albedo=mix(albedo,vec3(.51,.46,.38),detail*.53*(1.-clay.x*clay.y));
    }
    albedo*=1.-conditions.y*(.12+.17*up);
    albedo=mix(albedo,vec3(.77,.82,.89),up*conditions.z);
    vec3 result=albedo*light;
    if(kind==SCENERY_GLASS || kind==SCENERY_LITGLASS){
        vec3 ray=reflect(-v,n);
        ray.y=max(.025,ray.y);
        vec3 glass=skyField(normalize(ray)).rgb;
        float shade=clamp(.19+.81*coord.y,0.,1.);
        float room=hash(vec2(floor(P.z),floor(100.*mat.r)));
        float curtains=.49+.48*smoothstep(.26,.74,noise(vec2(face.x*5.,P.y*.32)));
        float blinds=1.-.087*smoothstep(.2,.67,fract(face.y*13.))*(1.-smoothstep(.27,.84,fwidth(face.y)*13.));
        // Recessed reveals and cool reflections on south-facing panes.
        vec2 border=min(coord,1.-coord);
        float reveal=smoothstep(.0,.066,min(border.x,border.y));
        result=albedo*skyTint*(.21+.37*curtains)*blinds*(.72+.28*reveal);
        result+=glass*(.014+.036*shade)*smoothstep(.04,.66,level);
        if(kind==SCENERY_LITGLASS) result+=mix(vec3(.81,.41,.17),vec3(.64,.584,.44),room)*
          (.19+.39*shade)*(.32+.68*room)*curtains*blinds*(1.-smoothstep(.07,.42,dayLight));
    }
    if(kind==SCENERY_TOWER && abs(n.y)<.5){
        // Window bays on the far skyline.
        result=albedo*(skyTint*.53+.23*directSun*max(0.,dot(n,sun)));
        vec2 bay=face/vec2(1.32,2.16);
        vec2 edge=abs(fract(bay)-.5);
        vec2 glass=1.-smoothstep(vec2(.24,.19),vec2(.38,.34),edge);
        float pane=glass.x*glass.y;
        result*=1.-pane*.54-.16*step(.953,fract(bay.y));
        result+=vec3(.56,.31,.132)*pane*step(.72,hash(floor(bay)))*(1.-smoothstep(.01,.44,dayLight));
    }
    float extinction=.0019+.002*conditions.x+.074*conditions.w;
    float mist=1.-exp(-range*(extinction+.00054*max(0.,range-21.)));
    return mix(result,mix(skyTint*.56,horizon*.31,.33),mist);
}
#endif
`
