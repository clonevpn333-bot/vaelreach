// "Lowkey" cel shading layered on three.js' physically based lighting.
// The PBR result stays dominant; a soft two-band ramp and slightly firmer shadow edges are blended in,
// and glossy surfaces get crisper highlights. Import this before any material compiles.
import * as THREE from 'three';

const C = THREE.ShaderChunk;
const TOON = 0.12; // 0 = pure PBR, 1 = hard cel bands

const HELPERS = `
float toonRamp(float ndl) {
  float pbr = clamp(ndl, 0.0, 1.0);
  float bands = smoothstep(-0.02, 0.10, ndl) * 0.72 + smoothstep(0.42, 0.56, ndl) * 0.28;
  return mix(pbr, bands, ${TOON.toFixed(2)});
}
float toonShadow(float s) { return mix(s, smoothstep(0.3, 0.7, s), ${(TOON * 0.9).toFixed(2)}); }
`;

let patched = false;
export function installToon() {
  if (patched) return; patched = true;
  let s = C.lights_physical_pars_fragment;
  s = s.replace('void RE_Direct_Physical(', HELPERS + '\nvoid RE_Direct_Physical(');
  s = s.replace('float dotNL = saturate( dot( geometryNormal, directLight.direction ) );\n\tvec3 irradiance = dotNL * directLight.color;',
    'float dotNL = toonRamp( dot( geometryNormal, directLight.direction ) );\n\tvec3 irradiance = dotNL * directLight.color;');
  // crisper specular on glossy materials only (rough terrain keeps its soft response)
  s = s.replace('reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;',
    `{ float sl = max(max(specularBRDF.r, specularBRDF.g), specularBRDF.b);
       vec3 crisp = specularBRDF / max(sl, 1e-4) * smoothstep(0.6, 0.9, sl) * 2.0;
       specularBRDF = mix(specularBRDF, crisp, ${(TOON * 0.7).toFixed(2)} * step(0.6, sl) * step(material.roughness, 0.45)); }
\t// specular keeps the physical N.L: the toon ramp is non-zero just past the terminator, where GGX's visibility term blows up
\treflectedLight.directSpecular += saturate( dot( geometryNormal, directLight.direction ) ) * directLight.color * specularBRDF * material.multiScatteringCompensation;`);
  C.lights_physical_pars_fragment = s;

  let b = C.lights_fragment_begin;
  b = b.replace('directLight.color *= ( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap[ i ]',
    'directLight.color *= ( directLight.visible && receiveShadow ) ? toonShadow( getShadow( directionalShadowMap[ i ]');
  b = b.replace('vDirectionalShadowCoord[ i ] ) :', 'vDirectionalShadowCoord[ i ] ) ) :');
  C.lights_fragment_begin = b;

  // optional rim light for characters/props (material.defines.TOON_RIM = '')
  C.lights_fragment_end = C.lights_fragment_end + `
#ifdef TOON_RIM
  {
    float rimNV = 1.0 - saturate(dot(geometryNormal, geometryViewDir));
    float rim = smoothstep(0.62, 0.72, rimNV);
    #if NUM_DIR_LIGHTS > 0
      vec3 rl = directionalLights[0].color * (0.35 + 0.65 * saturate(dot(geometryNormal, directionalLights[0].direction) + 0.5));
    #else
      vec3 rl = vec3(1.0);
    #endif
    reflectedLight.directDiffuse += rim * rl * 0.35 * material.diffuseColor;
  }
#endif
`;
  // Rain wetness on every PBR material. The weather drives it through scene.fog (a FogExp2 whose built-in fog is
  // disabled below): fogDensity = wetness 0..1, fogColor = (time, puddles 0..1, rain 0..1). Up-facing surfaces get
  // darker and glossier, flat ground collects puddles with rain ripples. Skinned characters only darken a little.
  C.fog_fragment = '';
  C.lights_physical_fragment = `
#if defined( USE_FOG ) && defined( FOG_EXP2 )
  if (fogDensity > 0.003) {
    float wet = fogDensity;
    vec3 upV = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    float up = clamp(dot(normal, upV), 0.0, 1.0);
    vec3 wpos = cameraPosition + transpose(mat3(viewMatrix)) * (-vViewPosition);
    #ifdef USE_SKINNING
      float w = wet * 0.4;
    #else
      float w = wet * (0.3 + 0.7 * smoothstep(0.25, 0.85, up));
    #endif
    diffuseColor.rgb *= 1.0 - 0.42 * w * smoothstep(0.25, 0.9, roughnessFactor);
    roughnessFactor = mix(roughnessFactor, 0.16, w * 0.8);
    #ifndef USE_SKINNING
    vec2 pq = wpos.xz * 0.21;
    vec2 pi = floor(pq), pf = fract(pq); pf = pf * pf * (3.0 - 2.0 * pf);
    float h00 = fract(sin(dot(pi, vec2(127.1, 311.7))) * 43758.5), h10 = fract(sin(dot(pi + vec2(1, 0), vec2(127.1, 311.7))) * 43758.5);
    float h01 = fract(sin(dot(pi + vec2(0, 1), vec2(127.1, 311.7))) * 43758.5), h11 = fract(sin(dot(pi + vec2(1, 1), vec2(127.1, 311.7))) * 43758.5);
    float pn = mix(mix(h00, h10, pf.x), mix(h01, h11, pf.x), pf.y);
    float puddle = smoothstep(0.92, 0.985, up) * smoothstep(0.62 - 0.22 * fogColor.g, 0.7 - 0.22 * fogColor.g, pn) * fogColor.g;
    if (puddle > 0.001) {
      // rain ripples: a ring per 0.6 m cell, each with its own phase
      vec2 rc = wpos.xz / 0.6, ri = floor(rc), rf = fract(rc) - 0.5;
      float ph = fract(sin(dot(ri, vec2(41.3, 289.1))) * 9137.7);
      float age = fract(fogColor.r * 1.3 + ph);
      vec2 o = rf - (vec2(fract(ph * 7.1), fract(ph * 13.7)) - 0.5) * 0.4; float rr = length(o);
      float ring = sin(clamp((rr - age * 0.45) * 40.0, -3.1416, 3.1416)) * (1.0 - age) * step(abs(rr - age * 0.45), 0.08) * fogColor.b;
      vec3 rippleN = normalize(upV + (viewMatrix * vec4(o.x / max(rr, 1e-3) * ring * 0.35, 0.0, o.y / max(rr, 1e-3) * ring * 0.35, 0.0)).xyz);
      normal = normalize(mix(normal, rippleN, puddle));
      diffuseColor.rgb *= 1.0 - 0.35 * puddle;
      roughnessFactor = mix(roughnessFactor, 0.03, puddle);
    }
    #endif
  }
#endif
` + C.lights_physical_fragment;
  // never let a NaN/Inf or a runaway highlight reach bloom (shows up as white sparkles in foliage)
  C.opaque_fragment = `outgoingLight = (any(isnan(outgoingLight)) || any(isinf(outgoingLight))) ? vec3(0.0) : clamp(outgoingLight, 0.0, 64.0);\n` + C.opaque_fragment;
  if (!C.lights_physical_pars_fragment.includes('toonRamp( dot')) console.warn('toon: diffuse patch did not apply');
  if (!C.lights_fragment_begin.includes('toonShadow( getShadow')) console.warn('toon: shadow patch did not apply');
}
