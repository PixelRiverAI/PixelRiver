// Part of PixelRiver (Pixel River Inc.), PixelRiver License 1.1: use inside your game; credit required. https://pixelriver.ai
// What comes and goes in play (crates, shots, debris), with a Havok body for as long as it is there. Give it the meshes,
// made hidden before stage.open(): one that is made in play is built then, which stops the frame, and removeFromScene()
// ends a mesh for good. spawn() shows one and gives it a body, despawn() takes the body away and hides it, and a pool with
// none left takes its oldest back.

import {
  createPhysicsAggregate,
  releasePhysicsShape,
  removePhysicsBody,
  setSubtreeVisible,
  type Mesh,
  type PhysicsAggregateOptions,
  type PhysicsBody,
  type PhysicsShape,
  type PhysicsShapeType,
  type PhysicsWorld,
} from '@babylonjs/lite';

export interface Spawned {
  mesh: Mesh;
  body: PhysicsBody;
  shape: PhysicsShape;
}

export class BodyPool {
  /** Live props, oldest first. */
  readonly active: Spawned[] = [];
  private readonly free: Mesh[];

  constructor(
    private readonly physics: PhysicsWorld,
    meshes: Mesh[],
    private readonly type: PhysicsShapeType,
    private readonly options: PhysicsAggregateOptions,
  ) {
    this.free = [...meshes];
  }

  /** Place a prop at (x, y, z) turned by `yaw` radians; the body starts from the mesh's transform. */
  spawn(x: number, y: number, z: number, yaw = 0): Spawned {
    if (!this.free.length) this.despawn(this.active[0]);
    const mesh = this.free.pop() as Mesh;
    mesh.position.set(x, y, z);
    mesh.rotation.set(0, yaw, 0);
    mesh.scaling.set(1, 1, 1);
    setSubtreeVisible(mesh, true);
    const { body, shape } = createPhysicsAggregate(this.physics, mesh, this.type, this.options);
    const s: Spawned = { mesh, body, shape };
    this.active.push(s);
    return s;
  }

  despawn(s: Spawned): void {
    const i = this.active.indexOf(s);
    if (i < 0) return;
    this.active.splice(i, 1);
    removePhysicsBody(this.physics, s.body);
    releasePhysicsShape(this.physics, s.shape);
    setSubtreeVisible(s.mesh, false);
    this.free.push(s.mesh);
  }

  /** The live prop that owns a body (from a collision or trigger event), if any. */
  find(body: PhysicsBody | null): Spawned | undefined {
    return body ? this.active.find((s) => s.body === body) : undefined;
  }

  clear(): void {
    for (const s of [...this.active]) this.despawn(s);
  }
}
