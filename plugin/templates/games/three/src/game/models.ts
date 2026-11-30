// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// Code-made 3D art: meshes and materials built from PALETTE (no asset files). TEMPLATE
// PLACEHOLDERS (grey greybox shapes): rebuild them to the game's art direction. Geometries and
// materials are shared, so spawning many pickups or hazards is cheap. Replace with the game's look.

import * as THREE from 'three';
import { PALETTE, TUNING } from '../core/constants';

const P = TUNING.player;

let pickupGeo: THREE.BufferGeometry | null = null;
let pickupMat: THREE.Material | null = null;
let hazardCore: THREE.BufferGeometry | null = null;
let spikeGeo: THREE.BufferGeometry | null = null;
let hazardMat: THREE.Material | null = null;

/** Floor texture: a tile with a border line and corner dots, repeated over the arena. */
export function floorTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = PALETTE.floor;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = PALETTE.grid;
  g.lineWidth = 3;
  g.strokeRect(0, 0, 256, 256);
  g.fillStyle = PALETTE.grid;
  for (const [x, y] of [
    [0, 0],
    [256, 0],
    [0, 256],
    [256, 256],
  ]) {
    g.beginPath();
    g.arc(x, y, 9, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export interface PlayerModel {
  group: THREE.Group;
  body: THREE.Mesh;
  ring: THREE.Mesh;
}

/** Glowing orb with an eye that faces local +x and a halo ring (its light is a pool light: world.ts lights). */
export function makePlayer(): PlayerModel {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.SphereGeometry(P.radius, 32, 20),
    new THREE.MeshStandardMaterial({ color: PALETTE.player, emissive: PALETTE.player, emissiveIntensity: 0.22, roughness: 0.35, metalness: 0.1 }),
  );
  body.castShadow = true;
  body.position.y = P.radius;
  const eye = new THREE.Mesh(new THREE.SphereGeometry(P.radius * 0.32, 16, 12), new THREE.MeshBasicMaterial({ color: PALETTE.playerCore }));
  eye.position.set(P.radius * 0.72, P.radius * 0.25, 0);
  const pupil = new THREE.Mesh(new THREE.SphereGeometry(P.radius * 0.15, 12, 8), new THREE.MeshBasicMaterial({ color: PALETTE.bg }));
  pupil.position.set(P.radius * 0.24, 0, 0);
  eye.add(pupil);
  body.add(eye);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(P.radius * 1.55, 0.05, 8, 48),
    new THREE.MeshBasicMaterial({ color: PALETTE.player, transparent: true, opacity: 0.7, toneMapped: false }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.06;
  group.add(body, ring);
  return { group, body, ring };
}

/** Faceted pickup; bob and spin it in the game loop. */
export function makePickup(): THREE.Mesh {
  pickupGeo ??= new THREE.OctahedronGeometry(TUNING.pickups.radius * 1.2, 0);
  pickupMat ??= new THREE.MeshStandardMaterial({
    color: PALETTE.pickup,
    emissive: PALETTE.pickup,
    emissiveIntensity: 0.45,
    roughness: 0.2,
    metalness: 0.35,
    flatShading: true,
  });
  const pickup = new THREE.Mesh(pickupGeo, pickupMat);
  pickup.scale.y = 1.4;
  pickup.castShadow = true;
  return pickup;
}

let glowTex: THREE.CanvasTexture | null = null;

/** Soft additive glow disc for the floor under glowing things (pickups). */
export function makeGlow(color: string, radius = 1.1): THREE.Mesh {
  if (!glowTex) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glowTex = new THREE.CanvasTexture(c);
  }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2, radius * 2),
    new THREE.MeshBasicMaterial({ map: glowTex, color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.02;
  return mesh;
}

/** Spiky mine: an icosahedron core with six cones. */
export function makeHazard(): THREE.Group {
  const r = TUNING.hazards.radius;
  hazardCore ??= new THREE.IcosahedronGeometry(r * 0.8, 0);
  spikeGeo ??= new THREE.ConeGeometry(r * 0.28, r * 0.75, 6);
  hazardMat ??= new THREE.MeshStandardMaterial({
    color: PALETTE.hazard,
    emissive: PALETTE.hazardDark,
    emissiveIntensity: 0.8,
    roughness: 0.45,
    flatShading: true,
  });
  const group = new THREE.Group();
  const core = new THREE.Mesh(hazardCore, hazardMat);
  core.castShadow = true;
  group.add(core);
  const dirs = [
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(0, -1, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, 0, -1),
  ];
  for (const d of dirs) {
    const spike = new THREE.Mesh(spikeGeo, hazardMat);
    spike.position.copy(d).multiplyScalar(r * 0.85);
    spike.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    spike.castShadow = true;
    group.add(spike);
  }
  return group;
}

/** Flat ring on the floor (pickup bursts, edge warnings). */
export function makeFloorRing(color: string, inner = 0.5, outer = 0.7): THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial> {
  const mesh = new THREE.Mesh(
    new THREE.RingGeometry(inner, outer, 40),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.03;
  return mesh;
}
