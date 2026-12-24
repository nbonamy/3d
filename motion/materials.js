import { trees } from './stadium.js'
import { rng } from '../engine/geometry.js'

function paint(w, h, draw) {
  const image = document.createElement('canvas')
  image.width = w
  image.height = h
  const ctx = image.getContext('2d')
  draw(ctx, w, h)
  return image.toDataURL()
}

// The two halves of the singlet atlas are cut at its side seams.
function singlet(ctx, w, h) {
  ctx.translate(0, h)
  ctx.scale(1, -1)
  ctx.fillStyle = '#d2f747'
  ctx.fillRect(0, 0, w, h)
  for (const x of [256, 768]) {
    ctx.save()
    ctx.translate(x, 0)
    ctx.save()
    ctx.transform(1, -0.38, 0, 1, 0, 0)
    ctx.fillStyle = '#748912'
    for (let i = 0; i < 13; i++) ctx.fillRect(-235, 603 + i * 18, 470, 1 + i * 0.7)
    ctx.fillStyle = '#1b2731'
    ctx.fillRect(-235, 808, 470, 132)
    ctx.restore()
    for (const side of [-1, 1]) {
      ctx.save()
      ctx.scale(side, 1)
      ctx.fillStyle = '#202e31'
      ctx.beginPath()
      ctx.moveTo(238, 0)
      ctx.lineTo(272, 0)
      ctx.lineTo(272, 1024)
      ctx.lineTo(120, 1024)
      ctx.lineTo(172, 452)
      ctx.fill()
      ctx.restore()
    }
    ctx.translate(0, x < 512 ? 312 : 281)
    ctx.fillStyle = '#f6f5e9'
    ctx.fillRect(-118, 0, 236, 333)
    ctx.fillStyle = '#111f32'
    ctx.fillRect(-118, 0, 236, 57)
    ctx.fillStyle = '#fff9eb'
    ctx.textAlign = 'center'
    ctx.save()
    ctx.scale(0.68, 1)
    ctx.font = 'italic 900 43px Arial, sans-serif'
    ctx.fillText('STRIDE', 0, 44)
    ctx.restore()
    ctx.save()
    ctx.translate(-5, 268)
    ctx.scale(0.56, 1)
    ctx.fillStyle = '#111925'
    ctx.font = 'italic 900 251px Arial, sans-serif'
    ctx.fillText('27', 0, 0)
    ctx.restore()
    ctx.fillStyle = '#e65d30'
    ctx.fillRect(-108, 303, 216, 15)
    ctx.restore()
  }
}

// A repeating 2.44 m × 4 m section of two lanes with rubber granules.
// Keep the markings in the mipmapped albedo for stable edges at grazing angles.
function rubber(ctx, w, h) {
  const random = rng(14)
  ctx.fillStyle = '#a04636'
  ctx.fillRect(0, 0, w, h)
  for (const x of [w / 4, (3 * w) / 4]) {
    ctx.fillStyle = '#eddabe'
    ctx.fillRect(x - 5, 0, 10, h)
  }
  ctx.fillStyle = '#ebba64'
  ctx.fillRect(w / 4 + 7, 51, 26, 8)
  const pixels = ctx.getImageData(0, 0, w, h)
  const data = pixels.data
  for (let i = 0; i < data.length; i += 4) {
    const grain = (random() + random() - 1) * 62
    for (let k = 0; k < 3; k++) data[i + k] += grain
  }
  ctx.putImageData(pixels, 0, 0)
}

export function textures() {
  return {
    cutout: paint(1024, 512, (c, w, h) => trees(c, w, h, rng(1234))),
    jersey: paint(1024, 1024, singlet),
    track: paint(512, 1024, rubber),
  }
}

export const materials = {
  types: { cutout: 16 },
  surfaces: [
    { id: 10, texture: 'track', relief: 0.0014, roughness: 0.92 },
    { id: 11, roughness: 0.76 },
    { id: 12, texture: 'jersey', roughness: 0.89 },
    { id: 13, roughness: 0.52 },
    { id: 14, roughness: 0.95 },
  ],
  shader: {
    fragment: /* glsl */ `
    bool shadeSurface(float id,vec3 p,vec3 n,vec3 v,vec3 color,vec2 uv,out vec3 rgb){
      if(id==18.){
        float stripe=step(.5,fract(p.z/8.));
        float tufts=noise(p.xz*1.1)+noise(p.xz*12.)*.24;
        rgb=color*(.63+.42*tufts+.15*stripe);
        return true;
      }
#ifdef SURFACE_HDR
      if(id==13.){
        float facing=dot(n,sun);
        float key=visible(p,n);
        float falloff=smoothstep(-.35,.8,facing)*key;
        vec3 soft=vec3(.46,.51,.69)*(.71+.4*n.y);
        float fill=max(0.,dot(n,normalize(vec3(-1.,1.4,.51))));
        soft+=vec3(.51,.42,.26)*fill;
        soft+=vec3(.068,.045,.02)*(1.-n.y);
        rgb=color*(soft+sunlight*falloff*.48);
        float edge=pow(1.-clamp(dot(n,v),0.,1.),4.);
        rgb+=.051*skyTint*max(0.,n.y)+edge*vec3(.16,.104,.074);
        rgb+=vec3(.17,.142,.135)*pow(max(0.,dot(n,normalize(v+vec3(-.25,1.,.04)))),22.);
        rgb+=sunlight*key*.091*pow(max(0.,dot(n,normalize(sun+v))),26.);
        return true;
      }
#endif
      if(id!=15.)return false;
      vec3 dir=reflect(-v,n);
      vec3 lens=mix(vec3(.09,.022,.005),vec3(.11,.29,.45),smoothstep(.0,.48,dir.y));
      rgb=color+.18*lens;
#ifdef SURFACE_HDR
      rgb+=textureLod(radiance,dir,1.).rgb*lens*1.6;
#else
      rgb+=lens*max(.0,dir.y);
#endif
      return true;
    }
  `,
  },
}
