import * as THREE from 'three';
import {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';
import * as xb from 'xrblocks';
import {CricketDiorama} from './CricketDiorama.ts';
import {MatchEngine} from './MatchEngine.ts';
import {SoundEffects} from './SoundEffects.ts';
import {ScoreboardUI} from './ScoreboardUI.ts';

/**
 * Root XR Blocks scene script for CSPL Cricket Score XR.
 * Coordinates studio lighting, the match rules engine, procedural audio,
 * the 3D tabletop cricket stadium diorama, and the 3-card spatial UI cockpit.
 */
export class CSPLScene extends xb.Script {
  private engine = new MatchEngine();
  private sound = new SoundEffects();
  private diorama!: CricketDiorama;
  private scoreboardUI!: ScoreboardUI;
  private envTexture: THREE.Texture | null = null;
  private unsubscribeVisual?: () => void;

  init(): void {
    this.setupLightingAndEnvironment();

    this.diorama = new CricketDiorama();
    this.add(this.diorama);

    this.scoreboardUI = new ScoreboardUI(this.engine, this.sound, () =>
      this.diorama.resetTransform()
    );
    this.add(this.scoreboardUI);

    this.unsubscribeVisual = this.engine.onVisualEvent((event) => {
      this.sound.playShot(event.kind);
      this.diorama.triggerEvent(event);
    });
  }

  private setupLightingAndEnvironment(): void {
    // Cool sky / emerald turf hemisphere fill
    const hemiLight = new THREE.HemisphereLight(0xeef6ff, 0x1a382c, 2.2);
    hemiLight.position.set(0, 4, 0);
    this.add(hemiLight);

    // Warm stadium key directional light with tight shadows around the tabletop stadium
    const keyLight = new THREE.DirectionalLight(0xfff4e0, 2.4);
    keyLight.position.set(1.6, 3.2, 1.4);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 8;
    keyLight.shadow.camera.left = -1.2;
    keyLight.shadow.camera.right = 1.2;
    keyLight.shadow.camera.top = 1.2;
    keyLight.shadow.camera.bottom = -1.2;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    this.add(keyLight);

    // Subtle cool rim light to separate metallic bezel & floodlight trusses
    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 0.9);
    rimLight.position.set(-1.8, 2.1, -2.2);
    this.add(rimLight);

    // Procedural RoomEnvironment PMREM for realistic metallic highlights
    const renderer = xb.core.renderer;
    const scene = xb.core.scene;
    if (renderer instanceof THREE.WebGLRenderer && scene && !scene.environment) {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const roomEnv = new RoomEnvironment();
      this.envTexture = pmrem.fromScene(roomEnv, 0.04).texture;
      scene.environment = this.envTexture;
      roomEnv.dispose();
      pmrem.dispose();
    }
  }

  dispose(): void {
    this.unsubscribeVisual?.();
    this.sound.dispose();
    if (this.envTexture) {
      if (xb.core.scene?.environment === this.envTexture) {
        xb.core.scene.environment = null;
      }
      this.envTexture.dispose();
      this.envTexture = null;
    }
  }
}
