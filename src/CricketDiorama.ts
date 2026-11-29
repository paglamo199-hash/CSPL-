import * as THREE from 'three';
import * as xb from 'xrblocks';
import {ShotVisualEvent} from './types.ts';

interface ParticleState {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  rotVel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
}

interface FlyingPiece {
  mesh: THREE.Mesh;
  restPos: THREE.Vector3;
  restRot: THREE.Euler;
  vel: THREE.Vector3;
  rotVel: THREE.Vector3;
  active: boolean;
}

const PARTICLE_COUNT = 64;
const PITCH_LENGTH = 0.24;
const PITCH_WIDTH = 0.044;
const FIELD_RADIUS = 0.275;

const _dummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();

/**
 * Interactive 3D tabletop CSPL cricket stadium & animated pitch diorama.
 * Reacts live to every ball scored with 3D ball deliveries, willow bat swings,
 * glowing wagon-wheel shot arcs, flying LED wickets, and celebration bursts.
 */
export class CricketDiorama extends xb.Script {
  private viewer!: xb.ModelViewer;
  private stadiumGroup!: THREE.Group;

  private ballMesh!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshStandardMaterial>;
  private batPivot!: THREE.Group;
  private tracerMesh: THREE.Mesh<THREE.TubeGeometry, THREE.MeshBasicMaterial> | null = null;
  private boundaryMat!: THREE.MeshStandardMaterial;
  private floodlightMat!: THREE.MeshStandardMaterial;
  private stumpLedMat!: THREE.MeshStandardMaterial;

  private flyingStumps: FlyingPiece[] = [];
  private wicketTimer = 0;

  // Ball delivery & shot animation state
  private animPhase: 'idle' | 'bowling' | 'shot' | 'fade' = 'idle';
  private animTime = 0;
  private activeShot: ShotVisualEvent | null = null;
  private shotStart = new THREE.Vector3();
  private shotApex = new THREE.Vector3();
  private shotEnd = new THREE.Vector3();
  private batSwingProgress = 0;

  // Floodlight / boundary pulse
  private accentPulse = 0;
  private accentColor = new THREE.Color(0x15966c);

  // Instanced celebration particles
  private particleMesh!: THREE.InstancedMesh;
  private particles: ParticleState[] = [];

  // Track textures & disposable resources
  private disposables: Array<{dispose: () => void}> = [];
  private initialPos = new THREE.Vector3(0, 0.94, -1.04);

  init(): void {
    this.stadiumGroup = new THREE.Group();
    this.stadiumGroup.name = 'CSPL Cricket Stadium';

    this.buildBaseAndField();
    this.buildPitchAndCreases();
    this.buildStadiumRimAndFloodlights();
    this.buildStumpsAndBails();
    this.buildBatAndBall();
    this.buildParticles();

    this.viewer = new xb.ModelViewer({
      origin: 'center',
      castShadow: true,
      receiveShadow: true,
      manipulation: {
        actions: {
          translate: {faceCamera: false},
          rotate: {axis: 'y', space: 'world'},
          scale: {minScale: 0.65, maxScale: 1.75},
        },
      },
    });
    this.viewer.name = 'CSPL Tabletop Stadium Viewer';
    this.viewer.setContent(this.stadiumGroup);
    this.viewer.position.copy(this.initialPos);
    this.add(this.viewer);
  }

  resetTransform(): void {
    if (!this.viewer) return;
    this.viewer.position.copy(this.initialPos);
    this.viewer.rotation.set(0, 0, 0);
    this.viewer.scale.setScalar(1);
  }

  triggerEvent(event: ShotVisualEvent): void {
    this.activeShot = event;
    this.animPhase = 'bowling';
    this.animTime = 0;
    this.batSwingProgress = 0;
    this.resetStumps();
    this.clearTracer();

    // Compute shot destination vector based on event kind
    this.shotStart.set(0, 0.032, PITCH_LENGTH * 0.42);
    const angle = (Math.random() - 0.5) * Math.PI * 1.45;
    const dirX = Math.sin(angle);
    const dirZ = -Math.cos(angle);

    if (event.kind === 'six' || event.kind === 'victory') {
      const dist = FIELD_RADIUS * 1.24;
      this.shotEnd.set(dirX * dist, 0.04, dirZ * dist);
      this.shotApex.set(dirX * dist * 0.55, 0.25, dirZ * dist * 0.55);
      this.accentColor.setHex(0xfbbc04);
      this.accentPulse = 1.6;
    } else if (event.kind === 'four') {
      const dist = FIELD_RADIUS * 0.96;
      this.shotEnd.set(dirX * dist, 0.018, dirZ * dist);
      this.shotApex.set(dirX * dist * 0.5, 0.075, dirZ * dist * 0.5);
      this.accentColor.setHex(0x1ee6a3);
      this.accentPulse = 1.25;
    } else if (event.kind === 'run') {
      const dist = FIELD_RADIUS * (0.38 + Math.min(event.runs, 3) * 0.14);
      this.shotEnd.set(dirX * dist, 0.016, dirZ * dist);
      this.shotApex.set(dirX * dist * 0.5, 0.055, dirZ * dist * 0.5);
      this.accentColor.setHex(0x38bdf8);
      this.accentPulse = 0.6;
    } else if (event.kind === 'wide' || event.kind === 'noball') {
      const side = Math.random() > 0.5 ? 1 : -1;
      this.shotEnd.set(side * 0.065, 0.016, PITCH_LENGTH * 0.72);
      this.shotApex.set(side * 0.04, 0.04, PITCH_LENGTH * 0.55);
      this.accentColor.setHex(0xf59e0b);
      this.accentPulse = 0.85;
    } else if (event.kind === 'wicket') {
      this.shotEnd.set(0, 0.032, PITCH_LENGTH * 0.49);
      this.shotApex.set(0, 0.04, PITCH_LENGTH * 0.45);
      this.accentColor.setHex(0xef4444);
      this.accentPulse = 1.5;
    } else {
      // dot ball defensive block
      this.shotEnd.set(dirX * 0.055, 0.016, PITCH_LENGTH * 0.34);
      this.shotApex.set(dirX * 0.028, 0.032, PITCH_LENGTH * 0.38);
      this.accentColor.setHex(0x94a3b8);
      this.accentPulse = 0.35;
    }
  }

  update(): void {
    const dt = Math.min(xb.getDeltaTime(), 0.05);
    if (!this.stadiumGroup) return;

    this.updateBallAndBat(dt);
    this.updateFlyingStumps(dt);
    this.updateAccentLights(dt);
    this.updateParticles(dt);
  }

  private updateBallAndBat(dt: number): void {
    const bowlerZ = -PITCH_LENGTH * 0.46;
    const bounceZ = PITCH_LENGTH * 0.14;
    const batterZ = PITCH_LENGTH * 0.43;

    if (this.animPhase === 'idle') {
      // Gentle showcase orbit hover on the ball above the pitch center
      const t = performance.now() * 0.0014;
      this.ballMesh.position.set(
        Math.cos(t) * 0.012,
        0.034 + Math.sin(t * 2.2) * 0.005,
        0
      );
      this.ballMesh.rotation.y += dt * 1.4;
      this.batPivot.rotation.x = THREE.MathUtils.damp(
        this.batPivot.rotation.x,
        -0.18,
        6,
        dt
      );
      this.batPivot.rotation.z = THREE.MathUtils.damp(
        this.batPivot.rotation.z,
        0.08,
        6,
        dt
      );
      return;
    }

    this.animTime += dt;

    if (this.animPhase === 'bowling') {
      const duration = 0.36;
      const u = Math.min(1, this.animTime / duration);

      // Two-segment pitch bounce
      if (u < 0.62) {
        const s = u / 0.62;
        const z = THREE.MathUtils.lerp(bowlerZ, bounceZ, s);
        const y = THREE.MathUtils.lerp(0.068, 0.018, s * s);
        const x =
          this.activeShot?.kind === 'wide' ? Math.sin(s * Math.PI * 0.5) * 0.032 : 0;
        this.ballMesh.position.set(x, y, z);
      } else {
        const s = (u - 0.62) / 0.38;
        const z = THREE.MathUtils.lerp(bounceZ, batterZ, s);
        const y = 0.018 + Math.sin(s * Math.PI * 0.72) * 0.022;
        const x = this.activeShot?.kind === 'wide' ? 0.038 : 0;
        this.ballMesh.position.set(x, y, z);
      }
      this.ballMesh.rotation.x += dt * 18;

      // Backlift bat during delivery
      this.batPivot.rotation.x = THREE.MathUtils.damp(
        this.batPivot.rotation.x,
        -0.82,
        14,
        dt
      );

      if (u >= 1) {
        this.animPhase = 'shot';
        this.animTime = 0;
        this.onBallReachesCrease();
      }
      return;
    }

    if (this.animPhase === 'shot') {
      const shotDuration =
        this.activeShot?.kind === 'six' || this.activeShot?.kind === 'victory'
          ? 0.95
          : this.activeShot?.kind === 'four'
            ? 0.62
            : 0.48;
      const u = Math.min(1, this.animTime / shotDuration);

      // Quadratic Bezier flight from shotStart -> shotApex -> shotEnd
      const inv = 1 - u;
      this.ballMesh.position.set(
        inv * inv * this.shotStart.x + 2 * inv * u * this.shotApex.x + u * u * this.shotEnd.x,
        inv * inv * this.shotStart.y + 2 * inv * u * this.shotApex.y + u * u * this.shotEnd.y,
        inv * inv * this.shotStart.z + 2 * inv * u * this.shotApex.z + u * u * this.shotEnd.z
      );
      this.ballMesh.rotation.x -= dt * 22;
      this.ballMesh.rotation.z += dt * 9;

      // Bat follow-through swing
      this.batSwingProgress = Math.min(1, this.batSwingProgress + dt * 6);
      const targetSwing =
        this.activeShot?.kind === 'wicket' || this.activeShot?.kind === 'wide'
          ? -0.22
          : 0.88;
      this.batPivot.rotation.x = THREE.MathUtils.damp(
        this.batPivot.rotation.x,
        targetSwing,
        14,
        dt
      );

      if (u >= 1) {
        this.animPhase = 'fade';
        this.animTime = 0;
      }
      return;
    }

    if (this.animPhase === 'fade') {
      this.batPivot.rotation.x = THREE.MathUtils.damp(
        this.batPivot.rotation.x,
        -0.18,
        5,
        dt
      );
      if (this.tracerMesh) {
        const opacity = Math.max(0, 0.85 - this.animTime * 0.45);
        this.tracerMesh.material.opacity = opacity;
      }
      if (this.animTime > 2.2) {
        this.clearTracer();
        this.animPhase = 'idle';
      }
    }
  }

  private onBallReachesCrease(): void {
    if (!this.activeShot) return;

    if (this.activeShot.kind === 'wicket') {
      this.scatterStumps();
      this.spawnBurst(new THREE.Vector3(0, 0.055, PITCH_LENGTH * 0.48), 0xef4444, 34);
    } else {
      this.buildShotTracer(this.activeShot.kind);
      if (this.activeShot.kind === 'six' || this.activeShot.kind === 'victory') {
        this.spawnBurst(new THREE.Vector3(0, 0.14, 0), 0xfbbc04, 56);
      } else if (this.activeShot.kind === 'four') {
        this.spawnBurst(
          new THREE.Vector3(this.shotEnd.x * 0.8, 0.06, this.shotEnd.z * 0.8),
          0x1ee6a3,
          36
        );
      }
    }
  }

  private buildShotTracer(kind: ShotVisualEvent['kind']): void {
    this.clearTracer();
    const curve = new THREE.QuadraticBezierCurve3(
      this.shotStart.clone(),
      this.shotApex.clone(),
      this.shotEnd.clone()
    );
    const radius = kind === 'six' || kind === 'victory' ? 0.0042 : 0.003;
    const geom = new THREE.TubeGeometry(curve, 28, radius, 8, false);
    const color =
      kind === 'six' || kind === 'victory'
        ? 0xfbbc04
        : kind === 'four'
          ? 0x1ee6a3
          : kind === 'wide' || kind === 'noball'
            ? 0xf59e0b
            : 0x38bdf8;
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.tracerMesh = new THREE.Mesh(geom, mat);
    this.tracerMesh.xb = {pointerEvents: 'none'};
    this.stadiumGroup.add(this.tracerMesh);
  }

  private clearTracer(): void {
    if (!this.tracerMesh) return;
    this.stadiumGroup.remove(this.tracerMesh);
    this.tracerMesh.geometry.dispose();
    this.tracerMesh.material.dispose();
    this.tracerMesh = null;
  }

  private scatterStumps(): void {
    this.wicketTimer = 2.6;
    for (let i = 0; i < this.flyingStumps.length; i++) {
      const piece = this.flyingStumps[i];
      piece.active = true;
      const spreadX = (i - 2) * 0.055 + (Math.random() - 0.5) * 0.04;
      piece.vel.set(
        spreadX,
        0.32 + Math.random() * 0.24,
        0.18 + Math.random() * 0.16
      );
      piece.rotVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 12,
        (Math.random() - 0.5) * 14
      );
    }
  }

  private resetStumps(): void {
    this.wicketTimer = 0;
    for (const piece of this.flyingStumps) {
      piece.active = false;
      piece.mesh.position.copy(piece.restPos);
      piece.mesh.rotation.copy(piece.restRot);
    }
  }

  private updateFlyingStumps(dt: number): void {
    if (this.wicketTimer <= 0) return;
    this.wicketTimer -= dt;

    if (this.wicketTimer <= 0.45) {
      // Smoothly return stumps upright
      for (const piece of this.flyingStumps) {
        piece.mesh.position.lerp(piece.restPos, Math.min(1, dt * 10));
        piece.mesh.rotation.x = THREE.MathUtils.damp(piece.mesh.rotation.x, piece.restRot.x, 10, dt);
        piece.mesh.rotation.y = THREE.MathUtils.damp(piece.mesh.rotation.y, piece.restRot.y, 10, dt);
        piece.mesh.rotation.z = THREE.MathUtils.damp(piece.mesh.rotation.z, piece.restRot.z, 10, dt);
      }
      if (this.wicketTimer <= 0) {
        this.resetStumps();
      }
      return;
    }

    for (const piece of this.flyingStumps) {
      if (!piece.active) continue;
      piece.vel.y -= 1.45 * dt;
      piece.mesh.position.addScaledVector(piece.vel, dt);
      piece.mesh.rotation.x += piece.rotVel.x * dt;
      piece.mesh.rotation.y += piece.rotVel.y * dt;
      piece.mesh.rotation.z += piece.rotVel.z * dt;
      if (piece.mesh.position.y < 0.015) {
        piece.mesh.position.y = 0.015;
        piece.vel.y *= -0.35;
        piece.vel.x *= 0.72;
        piece.vel.z *= 0.72;
        piece.rotVel.multiplyScalar(0.75);
      }
    }
  }

  private updateAccentLights(dt: number): void {
    this.accentPulse = Math.max(0, this.accentPulse - dt * 0.9);
    const pulse = Math.min(1, this.accentPulse);
    this.boundaryMat.emissive.copy(this.accentColor);
    this.boundaryMat.emissiveIntensity = 0.18 + pulse * 1.1;

    this.floodlightMat.emissive.lerpColors(
      _tmpColor.setHex(0xe8f3ff),
      this.accentColor,
      pulse * 0.65
    );
    this.floodlightMat.emissiveIntensity = 1.2 + pulse * 1.4;

    if (this.wicketTimer > 0) {
      const flash = Math.sin(performance.now() * 0.03) > 0 ? 1.8 : 0.4;
      this.stumpLedMat.emissive.setHex(0xff2233);
      this.stumpLedMat.emissiveIntensity = flash;
    } else {
      this.stumpLedMat.emissive.setHex(0x15966c);
      this.stumpLedMat.emissiveIntensity = 0.25 + pulse * 0.8;
    }
  }

  private spawnBurst(origin: THREE.Vector3, hexColor: number, count: number): void {
    let spawned = 0;
    const baseColor = new THREE.Color(hexColor);
    const altColor = new THREE.Color(0xffffff);

    for (let i = 0; i < PARTICLE_COUNT && spawned < count; i++) {
      const p = this.particles[i];
      p.active = true;
      p.pos.copy(origin);
      const theta = Math.random() * Math.PI * 2;
      const speed = 0.16 + Math.random() * 0.28;
      p.vel.set(
        Math.cos(theta) * speed,
        0.24 + Math.random() * 0.34,
        Math.sin(theta) * speed
      );
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.rotVel.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );
      p.life = 0;
      p.maxLife = 0.75 + Math.random() * 0.55;
      p.scale = 0.65 + Math.random() * 0.85;

      _tmpColor.copy(spawned % 3 === 0 ? altColor : baseColor);
      this.particleMesh.setColorAt(i, _tmpColor);
      spawned++;
    }
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
  }

  private updateParticles(dt: number): void {
    let anyActive = false;
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      const p = this.particles[i];
      if (!p.active) {
        _dummy.position.set(0, -10, 0);
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      anyActive = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.particleMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }

      p.vel.y -= 0.72 * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rot.x += p.rotVel.x * dt;
      p.rot.y += p.rotVel.y * dt;
      p.rot.z += p.rotVel.z * dt;

      const fade = 1 - p.life / p.maxLife;
      _dummy.position.copy(p.pos);
      _dummy.rotation.copy(p.rot);
      _dummy.scale.setScalar(p.scale * fade);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
    }

    if (anyActive) {
      this.particleMesh.instanceMatrix.needsUpdate = true;
    }
  }

  private buildBaseAndField(): void {
    // Dark anodized tabletop plinth
    const plinthGeom = new THREE.CylinderGeometry(
      FIELD_RADIUS + 0.032,
      FIELD_RADIUS + 0.044,
      0.034,
      64
    );
    const plinthMat = new THREE.MeshStandardMaterial({
      color: 0x0f1a2d,
      roughness: 0.35,
      metalness: 0.72,
    });
    const plinth = new THREE.Mesh(plinthGeom, plinthMat);
    plinth.position.y = -0.017;
    plinth.receiveShadow = true;
    this.stadiumGroup.add(plinth);
    this.disposables.push(plinthGeom, plinthMat);

    // Metallic champagne-gold bezel ring around stadium base
    const bezelGeom = new THREE.TorusGeometry(FIELD_RADIUS + 0.034, 0.0045, 16, 72);
    const bezelMat = new THREE.MeshStandardMaterial({
      color: 0xd4a64a,
      roughness: 0.24,
      metalness: 0.88,
    });
    const bezel = new THREE.Mesh(bezelGeom, bezelMat);
    bezel.rotation.x = Math.PI / 2;
    bezel.position.y = 0.001;
    this.stadiumGroup.add(bezel);
    this.disposables.push(bezelGeom, bezelMat);

    // Lush mowed cricket outfield disk
    const turfTex = this.createTurfTexture();
    const fieldGeom = new THREE.CylinderGeometry(FIELD_RADIUS, FIELD_RADIUS, 0.01, 64);
    const fieldMat = new THREE.MeshStandardMaterial({
      map: turfTex,
      roughness: 0.86,
      metalness: 0.02,
    });
    const field = new THREE.Mesh(fieldGeom, fieldMat);
    field.position.y = 0.003;
    field.receiveShadow = true;
    this.stadiumGroup.add(field);
    this.disposables.push(turfTex, fieldGeom, fieldMat);

    // Illuminated white/emerald boundary rope
    const boundaryGeom = new THREE.TorusGeometry(FIELD_RADIUS - 0.016, 0.0042, 12, 72);
    this.boundaryMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0x15966c,
      emissiveIntensity: 0.2,
      roughness: 0.4,
      metalness: 0.1,
    });
    const boundary = new THREE.Mesh(boundaryGeom, this.boundaryMat);
    boundary.rotation.x = Math.PI / 2;
    boundary.position.y = 0.011;
    this.stadiumGroup.add(boundary);
    this.disposables.push(boundaryGeom, this.boundaryMat);
  }

  private buildPitchAndCreases(): void {
    const pitchTex = this.createPitchTexture();
    const pitchGeom = new THREE.BoxGeometry(PITCH_WIDTH, 0.004, PITCH_LENGTH);
    const pitchMat = new THREE.MeshStandardMaterial({
      map: pitchTex,
      roughness: 0.9,
      metalness: 0.0,
    });
    const pitch = new THREE.Mesh(pitchGeom, pitchMat);
    pitch.position.y = 0.01;
    pitch.receiveShadow = true;
    this.stadiumGroup.add(pitch);
    this.disposables.push(pitchTex, pitchGeom, pitchMat);
  }

  private buildStadiumRimAndFloodlights(): void {
    // Low curved spectator stand bowl
    const wallGeom = new THREE.CylinderGeometry(
      FIELD_RADIUS + 0.026,
      FIELD_RADIUS + 0.008,
      0.024,
      64,
      1,
      true
    );
    const wallMat = new THREE.MeshStandardMaterial({
      color: 0x172842,
      roughness: 0.55,
      metalness: 0.35,
      side: THREE.DoubleSide,
    });
    const wall = new THREE.Mesh(wallGeom, wallMat);
    wall.position.y = 0.016;
    this.stadiumGroup.add(wall);
    this.disposables.push(wallGeom, wallMat);

    // 4 Stadium Floodlight Towers
    const poleGeom = new THREE.CylinderGeometry(0.0032, 0.0052, 0.135, 10);
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.28,
      metalness: 0.85,
    });
    const housingGeom = new THREE.BoxGeometry(0.036, 0.018, 0.008);
    const housingMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.65,
    });
    const lampGeom = new THREE.PlaneGeometry(0.03, 0.012);
    this.floodlightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe8f3ff,
      emissiveIntensity: 1.2,
      roughness: 0.2,
    });
    this.disposables.push(
      poleGeom,
      poleMat,
      housingGeom,
      housingMat,
      lampGeom,
      this.floodlightMat
    );

    const towerAngles = [
      Math.PI * 0.22,
      Math.PI * 0.78,
      -Math.PI * 0.22,
      -Math.PI * 0.78,
    ];
    for (const angle of towerAngles) {
      const tower = new THREE.Group();
      const r = FIELD_RADIUS + 0.018;
      tower.position.set(Math.cos(angle) * r, 0.006, Math.sin(angle) * r);
      tower.lookAt(0, 0.006, 0);

      const pole = new THREE.Mesh(poleGeom, poleMat);
      pole.position.y = 0.068;
      pole.rotation.x = 0.07;
      tower.add(pole);

      const head = new THREE.Group();
      head.position.set(0, 0.136, 0.006);
      head.rotation.x = 0.42;

      const housing = new THREE.Mesh(housingGeom, housingMat);
      const lamp = new THREE.Mesh(lampGeom, this.floodlightMat);
      lamp.position.z = 0.0045;
      head.add(housing, lamp);

      tower.add(head);
      this.stadiumGroup.add(tower);
    }
  }

  private buildStumpsAndBails(): void {
    const stumpGeom = new THREE.CylinderGeometry(0.0022, 0.0024, 0.032, 12);
    const bailGeom = new THREE.CylinderGeometry(0.0014, 0.0014, 0.0085, 8);
    const woodMat = new THREE.MeshStandardMaterial({
      color: 0xf4d39b,
      roughness: 0.55,
      metalness: 0.05,
    });
    const ledBandGeom = new THREE.CylinderGeometry(0.00245, 0.00245, 0.005, 12);
    this.stumpLedMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0x15966c,
      emissiveIntensity: 0.35,
      roughness: 0.3,
    });
    this.disposables.push(stumpGeom, bailGeom, woodMat, ledBandGeom, this.stumpLedMat);

    const ends = [
      {z: PITCH_LENGTH * 0.46, dynamic: true},
      {z: -PITCH_LENGTH * 0.46, dynamic: false},
    ];

    for (const end of ends) {
      for (let i = -1; i <= 1; i++) {
        const stump = new THREE.Mesh(stumpGeom, woodMat);
        stump.position.set(i * 0.0085, 0.028, end.z);
        stump.castShadow = true;

        const ledBand = new THREE.Mesh(ledBandGeom, this.stumpLedMat);
        ledBand.position.y = 0.007;
        stump.add(ledBand);

        this.stadiumGroup.add(stump);
        if (end.dynamic) {
          this.flyingStumps.push({
            mesh: stump,
            restPos: stump.position.clone(),
            restRot: stump.rotation.clone(),
            vel: new THREE.Vector3(),
            rotVel: new THREE.Vector3(),
            active: false,
          });
        }
      }

      for (const offsetX of [-0.0043, 0.0043]) {
        const bail = new THREE.Mesh(bailGeom, woodMat);
        bail.rotation.z = Math.PI / 2;
        bail.position.set(offsetX, 0.045, end.z);
        this.stadiumGroup.add(bail);
        if (end.dynamic) {
          this.flyingStumps.push({
            mesh: bail,
            restPos: bail.position.clone(),
            restRot: bail.rotation.clone(),
            vel: new THREE.Vector3(),
            rotVel: new THREE.Vector3(),
            active: false,
          });
        }
      }
    }
  }

  private buildBatAndBall(): void {
    // Stitched leather cricket ball
    const ballTex = this.createBallTexture();
    const ballGeom = new THREE.SphereGeometry(0.0075, 24, 24);
    const ballMat = new THREE.MeshStandardMaterial({
      map: ballTex,
      roughness: 0.34,
      metalness: 0.08,
    });
    this.ballMesh = new THREE.Mesh(ballGeom, ballMat);
    this.ballMesh.castShadow = true;
    this.ballMesh.position.set(0, 0.034, 0);
    this.stadiumGroup.add(this.ballMesh);
    this.disposables.push(ballTex, ballGeom, ballMat);

    // Composite 3D Willow Cricket Bat
    this.batPivot = new THREE.Group();
    this.batPivot.position.set(0.018, 0.068, PITCH_LENGTH * 0.42);
    this.batPivot.rotation.set(-0.18, -0.3, 0.08);

    const willowMat = new THREE.MeshStandardMaterial({
      color: 0xe6c387,
      roughness: 0.62,
      metalness: 0.04,
    });
    const gripMat = new THREE.MeshStandardMaterial({
      color: 0x15966c,
      roughness: 0.78,
      metalness: 0.05,
    });
    const stickerMat = new THREE.MeshStandardMaterial({
      color: 0x0f1a2d,
      roughness: 0.38,
      metalness: 0.3,
    });

    const handleGeom = new THREE.CylinderGeometry(0.0022, 0.0024, 0.022, 10);
    const handle = new THREE.Mesh(handleGeom, gripMat);
    handle.position.y = -0.008;

    const bladeGeom = new THREE.BoxGeometry(0.011, 0.038, 0.0045);
    const blade = new THREE.Mesh(bladeGeom, willowMat);
    blade.position.y = -0.036;
    blade.castShadow = true;

    const spineGeom = new THREE.BoxGeometry(0.006, 0.033, 0.003);
    const spine = new THREE.Mesh(spineGeom, willowMat);
    spine.position.set(0, -0.037, -0.0025);

    const stickerGeom = new THREE.BoxGeometry(0.0095, 0.012, 0.005);
    const sticker = new THREE.Mesh(stickerGeom, stickerMat);
    sticker.position.set(0, -0.029, 0.0002);

    this.batPivot.add(handle, blade, spine, sticker);
    this.stadiumGroup.add(this.batPivot);
    this.disposables.push(
      willowMat,
      gripMat,
      stickerMat,
      handleGeom,
      bladeGeom,
      spineGeom,
      stickerGeom
    );
  }

  private buildParticles(): void {
    const geom = new THREE.OctahedronGeometry(0.0065, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xffffff,
      emissiveIntensity: 0.45,
      roughness: 0.25,
      metalness: 0.65,
    });
    this.particleMesh = new THREE.InstancedMesh(geom, mat, PARTICLE_COUNT);
    this.particleMesh.frustumCulled = false;
    this.particleMesh.xb = {pointerEvents: 'none'};

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      this.particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        rotVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        scale: 1,
      });
      _dummy.position.set(0, -10, 0);
      _dummy.scale.setScalar(0.0001);
      _dummy.updateMatrix();
      this.particleMesh.setMatrixAt(i, _dummy.matrix);
      this.particleMesh.setColorAt(i, _tmpColor.setHex(0xfbbc04));
    }
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.stadiumGroup.add(this.particleMesh);
    this.disposables.push(geom, mat);
  }

  private createTurfTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    // Mowed grass stripes
    const stripes = 14;
    const stripeW = canvas.width / stripes;
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#187c52' : '#1d9160';
      ctx.fillRect(i * stripeW, 0, stripeW + 1, canvas.height);
    }

    // Subtle concentric mowing rings
    const cx = 256;
    const cy = 256;
    for (let r = 40; r <= 240; r += 34) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.05)';
      ctx.lineWidth = 14;
      ctx.stroke();
    }

    // 30-yard fielding circle (dashed white ring)
    ctx.save();
    ctx.setLineDash([12, 9]);
    ctx.beginPath();
    ctx.arc(cx, cy, 132, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.restore();

    // Subtle infield grass border
    ctx.beginPath();
    ctx.arc(cx, cy, 240, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle CSPL emblem on the outfield
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CSPL', cx - 148, cy + 10);
    ctx.fillText('CSPL', cx + 148, cy + 10);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createPitchTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#d8bc8b';
    ctx.fillRect(0, 0, 128, 512);

    // Subtle clay grain & wear marks
    ctx.fillStyle = 'rgba(130, 96, 56, 0.14)';
    for (let i = 0; i < 90; i++) {
      const x = Math.random() * 128;
      const y = Math.random() * 512;
      ctx.fillRect(x, y, 3 + Math.random() * 5, 4 + Math.random() * 12);
    }

    // White popping & bowling creases at both ends
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    const drawEnd = (yBowling: number, yPopping: number) => {
      ctx.beginPath();
      ctx.moveTo(10, yBowling);
      ctx.lineTo(118, yBowling);
      ctx.moveTo(4, yPopping);
      ctx.lineTo(124, yPopping);
      // Return creases
      ctx.moveTo(16, yPopping);
      ctx.lineTo(16, yBowling + (yBowling < yPopping ? -20 : 20));
      ctx.moveTo(112, yPopping);
      ctx.lineTo(112, yBowling + (yBowling < yPopping ? -20 : 20));
      ctx.stroke();
    };
    drawEnd(36, 72);
    drawEnd(476, 440);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }

  private createBallTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(0, 0, 256, 128);

    // Stitched white seam band
    ctx.fillStyle = '#7f1d1d';
    ctx.fillRect(0, 56, 256, 16);

    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(0, 61);
    ctx.lineTo(256, 61);
    ctx.moveTo(0, 67);
    ctx.lineTo(256, 67);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  dispose(): void {
    this.clearTracer();
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables = [];
  }
}
