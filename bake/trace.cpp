// Offline diffuse path tracer. Values are scene-linear irradiance / pi.
// RGB stores reflected illumination only. A stores direct sky visibility.
#include <algorithm>
#include <array>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <fstream>
#include <iostream>
#include <thread>
#include <vector>
using namespace std;

struct V {
    float x=0,y=0,z=0;
    float operator[](int a)const {return a==0?x:a==1?y:z;}
    V operator+(V b)const{return {x+b.x,y+b.y,z+b.z};}
    V operator-(V b)const{return {x-b.x,y-b.y,z-b.z};}
    V operator*(V b)const{return {x*b.x,y*b.y,z*b.z};}
    V operator*(float s)const{return {x*s,y*s,z*s};}
    float dot(V b)const{return x*b.x+y*b.y+z*b.z;}
    V cross(V b)const{return {y*b.z-z*b.y,z*b.x-x*b.z,x*b.y-y*b.x};}
    V unit()const{return *this*(1/sqrtf(max(1e-20f,dot(*this))));}
};
struct Bounds {
    V lo{1e6,1e6,1e6},hi{-1e6,-1e6,-1e6};
    void extend(V p){
        lo={min(lo.x,p.x),min(lo.y,p.y),min(lo.z,p.z)};
        hi={max(hi.x,p.x),max(hi.y,p.y),max(hi.z,p.z)};
    }
    bool intersects(V origin,V inv,float end)const{
        V a=(lo-origin)*inv,b=(hi-origin)*inv;
        return max(max(min(a.x,b.x),min(a.y,b.y)),max(0.f,min(a.z,b.z)))<=
               min(min(max(a.x,b.x),max(a.y,b.y)),min(end,max(a.z,b.z)));
    }
};
struct Tri {V p,u,v,n,albedo,mid;};
struct Node {Bounds bounds; int begin,count,left,right,axis;};
vector<Tri> tris;
vector<Node> nodes;
int build(int l,int r){
    int id=nodes.size();
    nodes.emplace_back();
    Node n{};Bounds centers;
    for(int i=l;i<r;i++){
        auto &t=tris[i];
        n.bounds.extend(t.p);n.bounds.extend(t.p+t.u);n.bounds.extend(t.p+t.v);
        centers.extend(t.mid);
    }
    if(r-l<=5){n.begin=l;n.count=r-l;}
    else {
        V d=centers.hi-centers.lo;
        int axis=n.axis=d.x>d.y?(d.x>d.z?0:2):(d.y>d.z?1:2);
        int mid=(l+r)/2;
        nth_element(tris.begin()+l,tris.begin()+mid,tris.begin()+r,
            [axis](const Tri&a,const Tri&b){return a.mid[axis]<b.mid[axis];});
        n.left=build(l,mid);n.right=build(mid,r);
    }
    nodes[id]=n;
    return id;
}
template<bool shadow=false> int hit(V p,V d,float &end){
    int stack[64]={0},count=1,result=-1;
    auto inv=[](float x){return abs(x)<1e-12f?1e12f:1/x;};
    V reciprocal{inv(d.x),inv(d.y),inv(d.z)};
    while(count){
        auto &n=nodes[stack[--count]];
        if(!n.bounds.intersects(p,reciprocal,end))continue;
        if(!n.count){
            bool lower=d[n.axis]>=0;
            stack[count++]=lower?n.right:n.left;
            stack[count++]=lower?n.left:n.right;
            continue;
        }
        for(int i=n.begin;i<n.begin+n.count;i++){
            const auto &t=tris[i];
            V h=d.cross(t.v);
            float det=t.u.dot(h);
            if(abs(det)<1e-9f)continue;
            V s=p-t.p;
            float u=s.dot(h)/det;
            if(u<0||u>1)continue;
            V q=s.cross(t.u);
            float v=d.dot(q)/det;
            if(v<0||u+v>1)continue;
            float time=t.v.dot(q)/det;
            if(time>.0005f && time<end){
                if constexpr(shadow)return i;
                result=i;end=time;
            }
        }
    }
    return result;
}

struct Sampler{
    uint32_t seed;
    float next(){
        seed^=seed<<13; seed^=seed>>17; seed^=seed<<5;
        return (seed>>8)*0x1p-24f;
    }
    V sphere(float x,float y){
        float z=2*x-1,r=sqrtf(max(0.f,1-z*z)),a=y*6.2831853f;
        return {cosf(a)*r,sinf(a)*r,z};
    }
    // Projected solid angle sampling by normalizing the sum of n and a uniform sphere point.
    V diffuse(V n){float a=next(),b=next();return (sphere(a,b)+n).unit();}
};
struct Light{
    V rgb;float sky=0;
    Light operator+(Light b)const{return {rgb+b.rgb,sky+b.sky};}
    Light operator*(float w)const{return {rgb*w,sky*w};}
};
struct PointLight { V position,color; };
vector<PointLight> lights;
V sun,solar,skyColor;
Light gather(V p,V normal,int spp,uint32_t key){
    Sampler r{(key+1)*2654435769u};
    Light sum{};
    float rotation=r.next();
    for(int i=0;i<spp;i++){
        V d=(normal+r.sphere((i+r.next())/spp,fmodf(rotation+i*.618033989f,1.f))).unit();
        V o=p,weight{1,1,1};
        for(int b=0;b<=3;b++){
            float t=1000;
            int id=hit(o,d,t);
            if(id<0){
                if(!b)sum.sky+=1;
                else sum.rgb=sum.rgb+weight*skyColor;
                break;
            }
            if(b==3)break;
            const Tri &tri=tris[id];
            V n=tri.n.dot(d)<0?tri.n:tri.n*-1;
            o=o+d*t+n*.002f;
            weight=weight*tri.albedo;
            float cosLight=n.dot(sun),end=100;
            if(cosLight>0 && hit<true>(o,sun,end)<0)sum.rgb=sum.rgb+weight*solar*cosLight;
            for(const auto &light:lights){
                V l=light.position-o;
                float dist2=l.dot(l);
                if(n.dot(l)<=0 || dist2>=225)continue;
                end=sqrtf(dist2);l=l*(1/end);
                if(hit<true>(o,l,end)<0)sum.rgb=sum.rgb+weight*light.color*(n.dot(l)/(dist2+.36f));
            }
            if(b!=3)d=r.diffuse(n);
        }
    }
    return sum*(1.f/spp);
}
struct Chart{int x,y,w,h;V p,u,v,n;};
using Pixel=array<uint8_t,4>;
Pixel encode(Light c){
    auto byte=[](float v){return uint8_t(255*sqrtf(clamp(v*.25f,0.f,1.f))+.5f);};
    return {byte(c.rgb.x),byte(c.rgb.y),byte(c.rgb.z),uint8_t(clamp(c.sky,0.f,1.f)*255+.5f)};
}
int main(int argc,char **argv){
    if(argc!=3)return 1;
    int spp=clamp(atoi(argv[1]),1,4096),threads=clamp(atoi(argv[2]),1,32);
    ifstream in("scene.f32",ios::binary);
    in.exceptions(ios::failbit | ios::badbit);
    auto f=[&](){float x;in.read((char*)&x,4);return x;};
    auto num=[&](){return int(f());};
    auto vec=[&](){return V{f(),f(),f()};};
    int size=num(),nCharts=num(),nt=num();
    auto addLight=[](V position,V color){
        if(color.x || color.y || color.z)lights.push_back({position,color});
    };
    sun=vec();solar=vec();V core=vec();skyColor=vec();addLight(core,vec());
    V low=vec(),high=vec();
    int nx=num(),ny=num(),nz=num();
    vector<Chart> charts;
    for(int i=0;i<nCharts;i++)charts.push_back({num(),num(),num(),num(),vec(),vec(),vec(),vec()});
    for(int i=0;i<nt;i++){
        V a=vec(),b=vec(),c=vec(),u=b-a,v=c-a,k=vec();
        tris.push_back({a,u,v,u.cross(v).unit(),k,(a+b+c)*(1.f/3)});
    }
    if(in.peek()!=EOF){
        int count=num();
        for(int i=0;i<count;i++){
            V position=vec();
            addLight(position,vec());
        }
    }
    build(0,nt);
    cerr<<nt<<" triangles, "<<nCharts<<" charts, "<<spp<<" paths per texel, "<<threads<<" workers\n";
    vector<Pixel> atlas(size*size),grid(nx*ny*nz);
    atomic<int> next{0};
    auto worker=[&](){
        while(true){
            int i=next++;
            if(i>=nCharts){
                int j=i-nCharts;
                if(j>=int(grid.size()))return;
                V uv{float(j%nx)/(nx-1),float(j/nx%ny)/(ny-1),float(j/nx/ny)/(nz-1)};
                grid[j]=encode(gather(low+(high-low)*uv,{},spp*2,j));
                continue;
            }
            auto [x,y,w,h,p,u,v,n]=charts[i];
            vector<Light> raw(w*h);
            for(int j=0;j<h;j++)for(int k=0;k<w;k++){
                // Bias edge samples inward so perpendicular walls don't leak sky.
                V o=p+u*((k+.15f)/(w-.7f))+v*((j+.15f)/(h-.7f))+n*.003f;
                raw[j*w+k]=gather(o,n,spp,(y+j)*size+x+k);
            }
            // Small spatial filter, confined to the chart. Never blur across atlas seams.
            for(int j=-1;j<=h;j++)for(int k=-1;k<=w;k++){
                Light val{};
                int a=clamp(k,0,w-1),b=clamp(j,0,h-1);
                for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++){
                    int idx=clamp(b+dy,0,h-1)*w+clamp(a+dx,0,w-1);
                    val=val+raw[idx]*((dx?.2f:.6f)*(dy?.2f:.6f));
                }
                atlas[(y+j)*size+x+k]=encode(val);
            }
        }
    };
    vector<thread> pool;
    for(int i=0;i<threads;i++)pool.emplace_back(worker);
    for(auto &t:pool)t.join();
    auto save=[](const char* path,const vector<Pixel>& data){
        ofstream out(path,ios::binary);out.exceptions(ios::badbit|ios::failbit);
        out.write((const char*)data.data(),data.size()*sizeof(Pixel));
    };
    save("atlas.rgba",atlas);save("grid.rgba",grid);
    cerr<<grid.size()<<" probes. Bake complete.\n";
}
