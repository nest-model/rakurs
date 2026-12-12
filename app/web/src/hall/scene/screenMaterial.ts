import * as THREE from 'three';
import { SUBTITLE_BAND } from '@shared';

/** Процедурная медленная панорама: холмы степи на закате. Собственный материал, без внешних медиа. */
const frag = /* glsl */ `
precision highp float;
varying vec2 vUv;
uniform float uTime;
uniform float uSubs;
uniform sampler2D uSubsTex;
uniform float uAspect;

float hash(float n){ return fract(sin(n)*43758.5453); }
float noise(vec2 p){
  vec2 i=floor(p); vec2 f=fract(p); f=f*f*(3.0-2.0*f);
  float n=i.x+i.y*57.0;
  return mix(mix(hash(n),hash(n+1.0),f.x),mix(hash(n+57.0),hash(n+58.0),f.x),f.y);
}
float fbm(vec2 p){ float v=0.0; float a=0.5; for(int i=0;i<4;i++){ v+=a*noise(p); p*=2.03; a*=0.5;} return v; }

// высота гребня дюны для слоя
float ridge(float x, float base, float amp, float freq, float ph){
  float r = base + amp*(0.55*sin(x*freq+ph) + 0.3*sin(x*freq*2.13+ph*1.7) + 0.15*sin(x*freq*4.7+ph*0.3));
  return r;
}

void main(){
  vec2 uv = vUv;
  float x = uv.x * uAspect;
  float pan = uTime * 0.012; // медленная панорама
  // небо: тёплая дымка
  vec3 skyTop = vec3(0.42, 0.40, 0.58);
  vec3 skyHaze = vec3(0.97, 0.74, 0.52);
  vec3 col = mix(skyHaze, skyTop, smoothstep(0.45, 1.0, uv.y));
  col += 0.03 * (fbm(vec2(x*1.5 + pan*2.0, uv.y*3.0)) - 0.5);
  // солнце в дымке
  vec2 sun = vec2(0.66*uAspect - pan*0.2, 0.56);
  float sd = length((vec2(x,uv.y)-sun)*vec2(1.0,1.0));
  col += vec3(0.30,0.18,0.06) * exp(-sd*4.0);
  col = mix(col, vec3(1.0,0.93,0.78), smoothstep(0.05, 0.035, sd));

  // слои дюн от дальних к ближним
  for (int i=0; i<5; i++){
    float fi = float(i);
    float depth = 1.0 - fi/5.0;
    float base = 0.52 - fi*0.085;
    float amp = 0.035 + fi*0.03;
    float freq = 2.2 - fi*0.28;
    float speed = pan * (0.4 + fi*0.45);
    float xx = x + speed + fi*3.1;
    float h = ridge(xx, base, amp, freq, fi*1.3);
    if (uv.y < h){
      // освещённая и теневая сторона по производной гребня
      float dh = ridge(xx+0.01, base, amp, freq, fi*1.3) - h;
      float lit = smoothstep(-0.004, 0.006, dh);
      vec3 sand = mix(vec3(0.20,0.22,0.18), vec3(0.55,0.50,0.32), lit);
      sand = mix(sand, skyHaze, depth*0.55); // воздушная перспектива
      float ripples = 0.03*(fbm(vec2(xx*30.0, uv.y*60.0)) - 0.5); // трава
      sand += ripples*(1.0-depth)*0.6;
      // мягкий гребень
      float crest = smoothstep(0.012, 0.0, h-uv.y);
      sand = mix(sand, sand*1.08, crest*lit);
      col = sand;
    }
  }
  // маленькая фигура путника на гребне второго плана
  float fx = 0.38*uAspect;
  float fh = ridge(fx + pan*(0.4+2.0*0.45) + 2.0*3.1, 0.52-2.0*0.085, 0.035+2.0*0.03, 2.2-2.0*0.28, 2.0*1.3);
  vec2 d = vec2(x - fx, uv.y - (fh + 0.018));
  float body = step(abs(d.x), 0.0028) * step(abs(d.y), 0.016);
  float head = step(length(d - vec2(0.0, 0.021)), 0.0035);
  col = mix(col, vec3(0.10,0.08,0.09), clamp(body+head,0.0,1.0)*0.9);

  // зерно и лёгкая виньетка
  col += (hash(uv.x*1000.0+uv.y*7000.0+uTime)-0.5)*0.015;
  col *= 0.92 + 0.08*smoothstep(0.9, 0.3, length(uv-0.5));

  // тестовые субтитры — часть самой текстуры экрана
  if (uSubs > 0.5) {
    vec4 s = texture2D(uSubsTex, uv);
    col = mix(col, s.rgb, s.a);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

const vert = /* glsl */ `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
`;

export function makeSubtitleTexture(line1: string, line2: string, aspect: number) {
  const w = 2048;
  const h = Math.round(w / aspect);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, w, h);
  // строки внутри SUBTITLE_BAND (доли от низа экрана)
  const bandTop = h * (1 - SUBTITLE_BAND.to);
  const bandBottom = h * (1 - SUBTITLE_BAND.from);
  const lineH = (bandBottom - bandTop) / 2;
  const fontPx = Math.round(lineH * 0.74);
  g.font = `600 ${fontPx}px Inter, system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  [line1, line2].forEach((line, i) => {
    const y = bandTop + lineH * (i + 0.5);
    g.lineWidth = fontPx * 0.16;
    g.strokeStyle = 'rgba(0,0,0,0.85)';
    g.strokeText(line, w / 2, y);
    g.fillStyle = '#ffffff';
    g.fillText(line, w / 2, y);
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function makeScreenMaterial(aspect: number) {
  return new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms: {
      uTime: { value: 0 },
      uSubs: { value: 0 },
      uSubsTex: { value: null as THREE.Texture | null },
      uAspect: { value: aspect },
    },
    toneMapped: false,
  });
}
