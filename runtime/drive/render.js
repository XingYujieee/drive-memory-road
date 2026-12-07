/* Renderer and the one display transform: scene-linear HDR target → × 2^exposure → Blender's
   AgX (+ look) as a 3D LUT baked by tools/bake_view_lut.py → display sRGB. No other tone mapping. */
import * as T from 'three';
import { TOY } from './toy.js';

export async function createRenderer(canvas, { mobile }) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
  renderer.toneMapping = T.NoToneMapping;
  renderer.outputColorSpace = T.LinearSRGBColorSpace;        // the LUT already writes display values
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
  const meta = await (await fetch(new URL('./lut/view_lut.json', import.meta.url))).json();
  const luts = {};
  for (const [name, l] of Object.entries(meta.luts)) {
    const half = new Uint16Array(await (await fetch(new URL('./lut/' + l.file, import.meta.url))).arrayBuffer());
    const n = meta.size, rgba = new Uint16Array(n * n * n * 4);
    for (let i = 0; i < n * n * n; i++) { rgba[i * 4] = half[i * 3]; rgba[i * 4 + 1] = half[i * 3 + 1]; rgba[i * 4 + 2] = half[i * 3 + 2]; rgba[i * 4 + 3] = 0x3c00; }
    const t = new T.Data3DTexture(rgba, n, n, n);
    t.format = T.RGBAFormat; t.type = T.HalfFloatType; t.minFilter = t.magFilter = T.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = T.ClampToEdgeWrapping; t.unpackAlignment = 1; t.needsUpdate = true;
    luts[name] = { tex: t, offset: l.exposure_offset };
  }
  const [lo, hi] = meta.shaper_log2;
  // round 14: ambient occlusion from the depth buffer (desktop; ?noao off): objects sit on the ground instead of floating
  const AO = !mobile && !new URLSearchParams(location.search).has('noao');
  let target = new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, samples: mobile ? 0 : 2, depthBuffer: true, depthTexture: AO ? new T.DepthTexture(1, 1, T.UnsignedIntType) : null });
  const aoRT = AO ? new T.WebGLRenderTarget(1, 1, { type: T.HalfFloatType, depthBuffer: false }) : null;
  const AOU = { tDepth: { value: null }, projInv: { value: new T.Matrix4() }, res: { value: new T.Vector2(1, 1) }, pScale: { value: 1 }, near: { value: 0.3 }, far: { value: 30000 },
                aoR: { value: 1.6 }, aoK: { value: 2.4 }, aoFar: { value: 260 } };
  const LINZ = 'float linZ(float d){ float z = d * 2.0 - 1.0; return 2.0 * near * far / (far + near - z * (far - near)); }';
  const aoQuad = AO ? new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms: AOU, depthTest: false, depthWrite: false, glslVersion: T.GLSL3,
    vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      precision highp float; uniform sampler2D tDepth; uniform mat4 projInv; uniform vec2 res; uniform float pScale, near, far, aoR, aoK, aoFar; in vec2 vUv; out vec4 o;
      ${LINZ}
      vec3 vpos(vec2 uv){ float d = texture(tDepth, uv).r; vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); return p.xyz / p.w; }
      void main(){
        float d0 = texture(tDepth, vUv).r; if (d0 >= 1.0) { o = vec4(1.0, 1e5, 0.0, 1.0); return; }
        vec3 P = vpos(vUv); float dist = -P.z; vec2 px = 1.0 / res;
        if (dist > aoFar) { o = vec4(1.0, dist, 0.0, 1.0); return; }
        vec3 Pr = vpos(vUv + vec2(px.x, 0.0)), Pl = vpos(vUv - vec2(px.x, 0.0)), Pu = vpos(vUv + vec2(0.0, px.y)), Pd = vpos(vUv - vec2(0.0, px.y));
        vec3 dx = abs(Pr.z - P.z) < abs(P.z - Pl.z) ? Pr - P : P - Pl, dy = abs(Pu.z - P.z) < abs(P.z - Pd.z) ? Pu - P : P - Pd;
        vec3 N = normalize(cross(dx, dy)); if (dot(N, P) > 0.0) N = -N;
        float R = aoR * (1.0 + dist * 0.025), rp = min(R * pScale / dist, 110.0);           // a wider reach far off (a building's foot, a stand of trees)
        if (rp < 1.5) { o = vec4(1.0, dist, 0.0, 1.0); return; }
        float ang = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853, sum = 0.0;
        for (int i = 0; i < 12; i++) {
          float t = (float(i) + 0.5) / 12.0, a = ang + float(i) * 2.3999632;
          vec2 su = vUv + vec2(cos(a), sin(a)) * sqrt(t) * rp * px; if (su.x < 0.0 || su.y < 0.0 || su.x > 1.0 || su.y > 1.0) continue;
          vec3 v = vpos(su) - P; float vv = dot(v, v);
          float f = max(1.0 - vv / (R * R), 0.0);
          sum += f * max(dot(v, N) * inversesqrt(vv + 1e-6) - 0.1, 0.0);
        }
        float ao = clamp(1.0 - aoK * sum / 12.0 * 1.6, 0.0, 1.0);
        o = vec4(mix(ao, 1.0, smoothstep(aoFar * 0.45, aoFar, dist)), dist, 0.0, 1.0);
      }`,
  })) : null;
  if (aoQuad) aoQuad.frustumCulled = false;
  const aoScene = new T.Scene(); if (aoQuad) aoScene.add(aoQuad);
  // round 11: a pass between the scene and the grade (the intro's volumetric clouds): post(renderer, target) draws
  // into its own half-resolution target, composited here as scene x transmittance + in-scattered light
  const U = { src: { value: target.texture }, lut: { value: luts.global.tex }, exposure: { value: 0 }, lutN: { value: meta.size },
              dither: { value: 1 }, wb: { value: new T.Vector3(1, 1, 1) }, sat: { value: 1 }, tPost: { value: null }, postOn: { value: 0 },
              gCon: { value: 0 }, gBlk: { value: 0 }, gSh: { value: new T.Vector3(1, 1, 1) }, gHi: { value: new T.Vector3(1, 1, 1) }, gVig: { value: 0 },
              tAO: { value: aoRT?.texture ?? null }, aoOn: { value: 0 }, aoPx: { value: new T.Vector2(1, 1) }, tDepth: AOU.tDepth, near: AOU.near, far: AOU.far };
  const grade = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    uniforms: U, depthTest: false, depthWrite: false, glslVersion: T.GLSL3,
    vertexShader: 'out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */`
      precision highp float; precision highp sampler3D;
      uniform sampler2D src, tPost, tAO, tDepth; uniform sampler3D lut; uniform float exposure, lutN, dither, sat, postOn, gCon, gBlk, gVig, aoOn, near, far; uniform vec2 aoPx; uniform vec3 wb, gSh, gHi; in vec2 vUv; out vec4 outColor;
      ${LINZ}
      void main(){
        vec3 c = max(texture(src, vUv).rgb, 0.0);
        if (aoOn > 0.5) {      // round 14: the half-resolution occlusion, upsampled with depth-aware weights
          float dc = linZ(texture(tDepth, vUv).r), s = 0.0, w = 0.0;
          for (int i = 0; i < 5; i++) { vec2 o = i == 0 ? vec2(0.0) : vec2(i == 1 || i == 2 ? -1.0 : 1.0, i == 1 || i == 3 ? -1.0 : 1.0) * aoPx;
            vec2 a = texture(tAO, vUv + o).rg; float k = exp(-abs(a.y - dc) / (0.03 * dc + 0.05)) + 1e-4; s += a.x * k; w += k; }
          c *= s / w;
          ${new URLSearchParams(location.search).has('aoview') ? 'outColor = vec4(vec3(s / w), 1.0); return;' : ''}
        }
        if (postOn > 0.5) { vec4 p = texture(tPost, vUv); c = c * p.a + p.rgb; }
        c *= exp2(exposure) * wb;
        // the region's palette (round 9): white balance and saturation in scene-linear, before the view transform
        c = max(mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, sat), 0.0);
        vec3 x = clamp((log2(max(c, vec3(exp2(${lo.toFixed(5)})))) - ${lo.toFixed(5)}) / ${(hi - lo).toFixed(5)}, 0.0, 1.0);
        vec3 o = texture(lut, x * ((lutN - 1.0) / lutN) + 0.5 / lutN).rgb;
        // round 14 (look.js): the photographic grade after the view transform: black point, S-curve, split toning, vignette
        o = clamp((o - gBlk) / (1.0 - gBlk), 0.0, 1.0);
        o = mix(o, o * o * (3.0 - 2.0 * o), gCon);
        o *= mix(gSh, gHi, smoothstep(0.08, 0.7, dot(o, vec3(0.2126, 0.7152, 0.0722))));
        { vec2 v = vUv - 0.5; o *= 1.0 - gVig * smoothstep(0.15, 1.0, dot(v, v) * 2.0); }
        ${TOY ? `{ // round 16 · the toy look: more colour, lifted lavender shadows, warm highlights, no hard blacks
          o = clamp(o, 0.0, 1.0); float L = dot(o, vec3(0.2126, 0.7152, 0.0722));
          o = max(mix(vec3(L), o, 1.22), 0.0);
          o = vec3(0.075, 0.07, 0.095) + o * 0.9 + vec3(0.025, 0.012, -0.01) * smoothstep(0.4, 0.9, L); }` : ''}
        // 8-bit output: a little triangular dither so smooth skies do not band
        float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) + fract(sin(dot(gl_FragCoord.xy, vec2(39.3468, 11.135))) * 24634.6345) - 1.0;
        outColor = vec4(o + n * dither / 255.0, 1.0);
      }`,
  }));
  grade.frustumCulled = false;
  const gradeScene = new T.Scene(); gradeScene.add(grade);
  const gradeCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  let scale = 1;
  // GPU frame time: one query per frame, read back a few frames later
  const gl = renderer.getContext(), ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const timer = { q: [], active: null, samples: [],
    begin() { if (!ext || this.active) return; this.active = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, this.active); },
    end() {
      if (!ext || !this.active) return; gl.endQuery(ext.TIME_ELAPSED_EXT); this.q.push(this.active); this.active = null;
      while (this.q.length && gl.getQueryParameter(this.q[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = this.q.shift(); if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.samples.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6); gl.deleteQuery(q);
      }
      if (this.samples.length > 120) this.samples.splice(0, this.samples.length - 120);
    },
    ms() { return this.samples.length ? this.samples.reduce((a, b) => a + b, 0) / this.samples.length : null; },
  };
  const api = {
    renderer, target, luts, U, post: null,
    /** a depth texture on the scene target (the intro's clouds read it); off again frees it */
    setDepthTexture(on) {
      if (AO) on = true;                                              // (the occlusion needs it all the time)
      if (!!target.depthTexture === on) return;
      const w = target.width, h = target.height; target.dispose();
      target = new T.WebGLRenderTarget(w, h, { type: T.HalfFloatType, samples: mobile ? 0 : 2, depthBuffer: true, depthTexture: on ? new T.DepthTexture(w, h, T.UnsignedIntType) : null });
      api.target = target; U.src.value = target.texture;
    },
    setSize(w, h, ratio) {
      renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
      const s = renderer.getDrawingBufferSize(new T.Vector2());
      target.setSize(Math.round(s.x * scale), Math.round(s.y * scale)); aoRT?.setSize(Math.ceil(target.width / 2), Math.ceil(target.height / 2));
    },
    scale: () => scale,
    setScale(s) { scale = s; const d = renderer.getDrawingBufferSize(new T.Vector2()); target.setSize(Math.round(d.x * s), Math.round(d.y * s)); aoRT?.setSize(Math.ceil(target.width / 2), Math.ceil(target.height / 2)); },
    AOU, ao: AO,
    /** exposure: Blender view exposure (phase exposure + grade offset); lut: 'global' | 'sealed_04' */
    setGrade(exposure, lut = 'global', wb = [1, 1, 1], sat = 1, look = null) { U.exposure.value = exposure + (TOY ? 0.3 : 0); U.lut.value = luts[lut].tex; U.wb.value.set(...wb); U.sat.value = sat * (look?.gsat ?? 1);
      U.gCon.value = (look?.con ?? 0) * (TOY ? 0.25 : 1); U.gBlk.value = look?.blk ?? 0; U.gSh.value.fromArray(look?.sh ?? [1, 1, 1]); U.gHi.value.fromArray(look?.hi ?? [1, 1, 1]); U.gVig.value = (look?.vig ?? 0) * (TOY ? 0.3 : 1); },
    render(scene, camera) {
      timer.begin();
      renderer.setRenderTarget(target); renderer.render(scene, camera);
      if (AO && camera.isPerspectiveCamera && target.depthTexture && api.aoOn !== false) {
        AOU.tDepth.value = target.depthTexture; AOU.projInv.value.copy(camera.projectionMatrixInverse); AOU.near.value = camera.near; AOU.far.value = camera.far;
        AOU.res.value.set(aoRT.width, aoRT.height); AOU.pScale.value = camera.projectionMatrix.elements[5] * 0.5 * aoRT.height;
        renderer.setRenderTarget(aoRT); renderer.render(aoScene, gradeCam); U.aoOn.value = 1; U.aoPx.value.set(1 / aoRT.width, 1 / aoRT.height);
      } else U.aoOn.value = 0;
      if (api.post) { api.post(renderer, target, camera); U.postOn.value = 1; } else U.postOn.value = 0;
      renderer.setRenderTarget(null); renderer.render(gradeScene, gradeCam);
      timer.end();
    },
    /** GPU milliseconds per frame (EXT_disjoint_timer_query_webgl2), averaged over the last results */
    gpuMs: () => timer.ms(),
  };
  return api;
}
