// SPDX-License-Identifier: GPL-3.0-or-later
import * as THREE from 'three';
import type { Atlas } from './atlas';

const vertexShader = /* glsl */ `
precision highp sampler2D;
uniform sampler2D uSprites;
uniform float uLift;

in vec4 color;
in vec4 bounds;
in float sprite;

out vec2 vUv;
out vec4 vColor;
flat out vec4 vRect;
flat out vec4 vBounds;
flat out vec3 vNext;

void main() {
  int index = int(sprite + 0.5);
  int width = textureSize(uSprites, 0).x;
  ivec2 at = ivec2(index % width, index / width * 2);
  vRect = texelFetch(uSprites, at, 0);
  vNext = texelFetch(uSprites, at + ivec2(0, 1), 0).xyz;
  vUv = uv;
  vBounds = bounds;
  vColor = color;
  // Previews are drawn a hair larger so they never flicker against the blocks behind them.
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position + normal * uLift, 1.0);
}`;

const fragmentShader = /* glsl */ `
precision highp float;
uniform sampler2D uAtlas;
uniform float uAtlasSize;
uniform float uOpacity;

in vec2 vUv;
in vec4 vColor;
flat in vec4 vRect;
flat in vec4 vBounds;
flat in vec3 vNext;

out vec4 outColor;

void main() {
  vec2 size = vRect.zw;
  vec2 texel = vUv * size;
  vec2 dx = dFdx(texel);
  vec2 dy = dFdy(texel);
  float level = clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy)) + 1e-8), 0.0, 4.0);

  // Large pixels with smooth, one screen pixel wide edges: sharp when close, calm when far away.
  vec2 seam = floor(texel + 0.5);
  vec2 spread = clamp(abs(dx) + abs(dy), 1e-5, 1.0);
  vec2 p = seam + clamp((texel - seam) / spread, -0.5, 0.5);

  // Stay on the pixels that belong to this face, further inside the more the atlas is shrunk.
  // Otherwise the pixels next to them in the texture would show as a thin line along the edge.
  vec2 low = min(floor(vBounds.xy * size + 0.02), size - 1.0);
  vec2 high = max(low + 1.0, ceil(vBounds.zw * size - 0.02));
  vec2 inset = min(vec2(0.5 * exp2(ceil(level))), (high - low) * 0.5);
  p = clamp(p, low + inset, high - inset);

  vec4 texture0 = textureLod(uAtlas, (vRect.xy + p) / uAtlasSize, level);
  if (vNext.z > 0.0) texture0 = mix(texture0, textureLod(uAtlas, (vNext.xy + p) / uAtlasSize, level), vNext.z);

#ifdef TRANSLUCENT
  float alpha = texture0.a;
  if (alpha < 0.01) discard;
#else
  // Solid faces ignore the alpha channel. Others get a clean edge where it crosses one half.
  float a = texture0.a * (1.0 + level * 0.25);
  float alpha = vColor.a > 0.5 ? 1.0 : clamp((a - 0.5) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
  if (alpha < 0.05) discard;
#endif
  outColor = vec4(texture0.rgb * vColor.rgb, alpha * uOpacity);
}`;

export type BlockMaterial = THREE.ShaderMaterial;

/** Materials for block faces. Colours stay as they are in the texture files, like in the game. */
export function createMaterials(atlas: Atlas): { opaque: BlockMaterial; translucent: BlockMaterial } {
  const make = (translucent: boolean): BlockMaterial =>
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader,
      fragmentShader,
      uniforms: { ...atlas.uniforms, uOpacity: { value: 1 }, uLift: { value: 0 } },
      defines: translucent ? { TRANSLUCENT: '' } : {},
      transparent: translucent,
      depthWrite: !translucent,
      // Smooths the edges of leaves and gratings together with the canvas's antialiasing.
      alphaToCoverage: !translucent,
    });
  return { opaque: make(false), translucent: make(true) };
}

/** See-through material for the preview of a block about to be placed. */
export function createGhostMaterial(atlas: Atlas): BlockMaterial {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader,
    fragmentShader,
    uniforms: { ...atlas.uniforms, uOpacity: { value: 0.6 }, uLift: { value: 0.002 } },
    transparent: true,
    depthWrite: true,
  });
}
