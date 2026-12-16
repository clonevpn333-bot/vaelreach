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
  // never let a NaN/Inf or a runaway highlight reach bloom (shows up as white sparkles in foliage)
  C.opaque_fragment = `outgoingLight = (any(isnan(outgoingLight)) || any(isinf(outgoingLight))) ? vec3(0.0) : clamp(outgoingLight, 0.0, 64.0);\n` + C.opaque_fragment;
  if (!C.lights_physical_pars_fragment.includes('toonRamp( dot')) console.warn('toon: diffuse patch did not apply');
  if (!C.lights_fragment_begin.includes('toonShadow( getShadow')) console.warn('toon: shadow patch did not apply');
}
