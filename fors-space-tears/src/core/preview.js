// Tiny look-dev harness (NOT the final film pipeline): plain forward render with ACES tone mapping.
// Used by test/*.html pages so each module can be checked in isolation with tools/shot.mjs.
import * as THREE from 'three';
import { installGBuffer } from './gbuffer.js';

export function createPreview({ width = 1080, height = 1920, exposure = 1.0, antialias = true } = {}) {
  installGBuffer();
  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(1); renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = exposure;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  return renderer;
}
export function params() { return Object.fromEntries(new URLSearchParams(location.search)); }
