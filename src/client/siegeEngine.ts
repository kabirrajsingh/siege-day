import * as CANNON from 'cannon-es';
import * as THREE from 'three';
import {
  CATAPULT_POS,
  GRAVITY_Y,
  launchVelocityFromShot,
  SKY_THEMES,
} from '../shared/castles';
import type {
  AmmoKind,
  BlockMaterial,
  CastleBlockDef,
  CastleDef,
  ShotRecord,
  SkyThemeId,
} from '../shared/types';
import { siegeAudio } from './audio';

export type ArchitectTool = BlockMaterial | 'plank' | 'erase';

export type EngineCallbacks = {
  onStateChange?: (state: {
    crownsClaimed: number;
    crownsTotal: number;
    destructionPct: number;
    projectileFlying: boolean;
    canSplit: boolean;
  }) => void;
  onShotSettled?: (stats: {
    crownsClaimed: number;
    crownsTotal: number;
    destructionPct: number;
  }) => void;
  onArchitectPlace?: (blocks: CastleBlockDef[]) => void;
  onAimTarget?: (target: BlockMaterial | 'ground' | 'water' | null) => void;
  onEventPopup?: (label: string, color: 'gold' | 'red' | 'blue') => void;
};

type BlockEntity = {
  def: CastleBlockDef;
  mesh: THREE.Object3D;
  body: CANNON.Body;
  spawnPos: THREE.Vector3;
  claimed: boolean;
  detonated: boolean;
  splashed: boolean;
  displaced: boolean;
};

type ProjectileEntity = {
  kind: AmmoKind;
  mesh: THREE.Object3D;
  body: CANNON.Body;
  age: number;
  detonated: boolean;
  isSubCluster?: boolean;
};

type ParticleVfx = {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  gravity: number;
};

type ShockwaveVfx = {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
};

export class SiegeEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private world: CANNON.World;

  private defaultMat: CANNON.Material;
  private skyMat: THREE.ShaderMaterial | null = null;
  private waterMesh: THREE.Mesh | null = null;
  private waterBaseZ: Float32Array | null = null;
  private boats: { group: THREE.Group; angle: number; radius: number; speed: number }[] = [];
  private clouds: THREE.Group[] = [];
  private grassMesh: THREE.Mesh | null = null;
  private cliffMeshes: THREE.Mesh[] = [];
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private explosionLight: THREE.PointLight;

  // Cached procedural CanvasTextures
  private woodTex: THREE.CanvasTexture;
  private stoneTex: THREE.CanvasTexture;
  private tntTex: THREE.CanvasTexture;

  // Catapult parts
  private catapultGroup: THREE.Group;
  private catapultArmGroup: THREE.Group;
  private loadedPreviewGroup: THREE.Group;
  private armWhipAnim = 0;

  // Aiming & Arc preview
  private currentAim: ShotRecord = { ammo: 'boulder', yaw: 0.25, pitch: 0.23, power: 0.4 };
  private arcDots: THREE.Mesh[] = [];
  private reticleGroup: THREE.Group;
  private reticleRingMat: THREE.MeshBasicMaterial;
  private reticleHalo: THREE.Mesh;
  private reticleHaloMat: THREE.MeshBasicMaterial;
  private reticleDotMat: THREE.MeshBasicMaterial;
  private showAimGuide = true;
  private lastAimTarget: BlockMaterial | 'ground' | 'water' | null = null;
  private lastSplinterMs = 0;

  // Camera state
  private orbitMode = false;
  private autoTurntable = false;
  private orbitAzimuth = 0.24;
  private orbitElevation = 0.42;
  private orbitDistance = 23;
  private cameraShake = 0;
  private slowMoTimer = 0;
  private camPosCurrent = new THREE.Vector3(2.8, 7.6, 23.5);
  private camLookCurrent = new THREE.Vector3(0, 2.4, -1.5);

  // Entities
  private blocks: BlockEntity[] = [];
  private pennants: THREE.Mesh[] = [];
  private projectiles: ProjectileEntity[] = [];
  private particles: ParticleVfx[] = [];
  private shockwaves: ShockwaveVfx[] = [];
  private castleGroup = new THREE.Group();
  private plateauStaticBodies: CANNON.Body[] = [];

  // Run state
  private castle: CastleDef | null = null;
  private crownsClaimed = 0;
  private crownsTotal = 0;
  private destructionPct = 0;
  private shotFlying = false;
  private activeClusterShot = false;
  private shotStartTime = 0;
  private settleTimer = 0;
  private lastTrailDotTime = 0;

  // Architect UGC state
  private architectMode = false;
  private architectTool: ArchitectTool = 'wood';
  private architectGhost: THREE.Mesh;
  private architectBlocks: CastleBlockDef[] = [];
  private raycaster = new THREE.Raycaster();
  private plateauPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private raf = 0;
  private disposed = false;
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: EngineCallbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#a8dcff', 0.011);

    const w = Math.max(320, container.clientWidth);
    const h = Math.max(240, container.clientHeight);
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.2, 220);
    this.camera.position.copy(this.camPosCurrent);
    this.camera.lookAt(this.camLookCurrent);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // Physics World
    this.world = new CANNON.World({
      gravity: new CANNON.Vec3(0, GRAVITY_Y, 0),
    });
    this.world.allowSleep = true;
    this.world.broadphase = new CANNON.SAPBroadphase(this.world);
    (this.world.solver as CANNON.GSSolver).iterations = 10;

    this.defaultMat = new CANNON.Material('default');
    const contactMat = new CANNON.ContactMaterial(this.defaultMat, this.defaultMat, {
      friction: 0.55,
      restitution: 0.2,
    });
    this.world.addContactMaterial(contactMat);
    this.world.defaultContactMaterial = contactMat;

    // Lighting
    this.hemiLight = new THREE.HemisphereLight('#b5e2fa', '#5c7c4a', 0.9);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight('#fff5d6', 2.05);
    this.sunLight.position.set(16, 26, 18);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 2;
    this.sunLight.shadow.camera.far = 75;
    this.sunLight.shadow.camera.left = -18;
    this.sunLight.shadow.camera.right = 18;
    this.sunLight.shadow.camera.top = 18;
    this.sunLight.shadow.camera.bottom = -18;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);

    this.explosionLight = new THREE.PointLight('#ff8c2b', 0, 22);
    this.scene.add(this.explosionLight);

    // Procedural block textures (zero external asset weight!)
    this.woodTex = this.makeWoodTexture();
    this.stoneTex = this.makeStoneTexture();
    this.tntTex = this.makeTntTexture();

    this.buildSkyAndOcean();
    this.buildIslandTerrain();
    this.scene.add(this.castleGroup);

    // Catapult
    const cat = this.buildCatapult();
    this.catapultGroup = cat.root;
    this.catapultArmGroup = cat.arm;
    this.loadedPreviewGroup = cat.preview;
    this.scene.add(this.catapultGroup);

    // Ballistic trajectory arc dots + target ring
    const dotGeo = new THREE.SphereGeometry(0.13, 10, 10);
    for (let i = 0; i < 32; i++) {
      const m = new THREE.Mesh(
        dotGeo,
        new THREE.MeshBasicMaterial({
          color: '#fff3b0',
          transparent: true,
          opacity: 0.92 - (i / 32) * 0.6,
        })
      );
      m.visible = false;
      this.scene.add(m);
      this.arcDots.push(m);
    }

    this.reticleGroup = new THREE.Group();
    this.reticleRingMat = new THREE.MeshBasicMaterial({
      color: '#ff5722',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.96,
      depthTest: false,
    });
    const mainRing = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.62, 24), this.reticleRingMat);
    mainRing.renderOrder = 10;
    this.reticleGroup.add(mainRing);

    const tickGeo = new THREE.PlaneGeometry(0.11, 0.3);
    const tickCoords: [number, number, number][] = [
      [0, 0.72, 0],
      [0, -0.72, 0],
      [0.72, 0, Math.PI / 2],
      [-0.72, 0, Math.PI / 2],
    ];
    for (const [tx, ty, rz] of tickCoords) {
      const tick = new THREE.Mesh(tickGeo, this.reticleRingMat);
      tick.position.set(tx, ty, 0);
      tick.rotation.z = rz;
      tick.renderOrder = 10;
      this.reticleGroup.add(tick);
    }

    this.reticleHaloMat = new THREE.MeshBasicMaterial({
      color: '#ff5722',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.55,
      depthTest: false,
    });
    this.reticleHalo = new THREE.Mesh(new THREE.RingGeometry(0.74, 0.86, 28), this.reticleHaloMat);
    this.reticleHalo.renderOrder = 10;
    this.reticleGroup.add(this.reticleHalo);

    this.reticleDotMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.98,
      depthTest: false,
    });
    const centerDot = new THREE.Mesh(new THREE.CircleGeometry(0.17, 14), this.reticleDotMat);
    centerDot.renderOrder = 11;
    this.reticleGroup.add(centerDot);

    this.reticleGroup.visible = false;
    this.scene.add(this.reticleGroup);

    // Architect placement ghost
    this.architectGhost = new THREE.Mesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.45,
        wireframe: false,
      })
    );
    this.architectGhost.visible = false;
    this.scene.add(this.architectGhost);

    this.updateCatapultVisuals();
    this.updateArcPreview();

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    this.startLoop();
  }

  private handleResize() {
    if (this.disposed) return;
    const w = Math.max(200, this.container.clientWidth);
    const h = Math.max(150, this.container.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  private makeWoodTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#c88442';
    ctx.fillRect(0, 0, 128, 128);

    // Subtle timber plank grain streaks
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#b47133' : '#d59352';
      ctx.fillRect(0, i * 5 + 1, 128, 2);
    }

    // Dark plank border seams
    ctx.strokeStyle = '#6b3e19';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 124);
    ctx.beginPath();
    ctx.moveTo(0, 64);
    ctx.lineTo(128, 64);
    ctx.stroke();

    // Corner nail dots
    ctx.fillStyle = '#3b200c';
    for (const [nx, ny] of [
      [10, 10],
      [118, 10],
      [10, 56],
      [118, 56],
      [10, 72],
      [118, 72],
      [10, 118],
      [118, 118],
    ] as const) {
      ctx.beginPath();
      ctx.arc(nx, ny, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private makeStoneTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#525c68';
    ctx.fillRect(0, 0, 128, 128);

    const tones = ['#8f9aa8', '#9aa6b5', '#7e8997', '#8995a3'];
    const rows = 4;
    const rh = 128 / rows;
    for (let r = 0; r < rows; r++) {
      const offset = r % 2 === 0 ? 0 : 32;
      for (let c = -1; c < 3; c++) {
        ctx.fillStyle = tones[(r * 3 + c + 4) % tones.length]!;
        ctx.fillRect(c * 64 + offset + 2, r * rh + 2, 60, rh - 4);
      }
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private makeTntTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#c81e1e';
    ctx.fillRect(0, 0, 128, 128);

    // Dark iron bands top & bottom
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 128, 18);
    ctx.fillRect(0, 110, 128, 18);

    // Bright yellow hazard stripe in center
    ctx.fillStyle = '#fde047';
    ctx.fillRect(0, 42, 128, 44);

    // Bold stenciled TNT
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('TNT', 64, 65);

    ctx.strokeStyle = '#7f1d1d';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 124, 124);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private buildSkyAndOcean() {
    // Gradient sky dome
    const skyGeo = new THREE.SphereGeometry(120, 24, 16);
    this.skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        topColor: { value: new THREE.Color('#2b7de9') },
        bottomColor: { value: new THREE.Color('#a8dcff') },
      },
      vertexShader: `
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        varying vec3 vWorldPos;
        void main() {
          float h = normalize(vWorldPos).y;
          float t = clamp(h * 1.4 + 0.15, 0.0, 1.0);
          gl_FragColor = vec4(mix(bottomColor, topColor, pow(t, 0.75)), 1.0);
        }
      `,
    });
    this.scene.add(new THREE.Mesh(skyGeo, this.skyMat));

    // Shimmering animated ocean water at y = -3.2
    const waterGeo = new THREE.PlaneGeometry(240, 240, 28, 28);
    const waterPos = waterGeo.attributes['position'] as THREE.BufferAttribute;
    this.waterBaseZ = new Float32Array(waterPos.count);
    for (let i = 0; i < waterPos.count; i++) {
      this.waterBaseZ[i] = waterPos.getZ(i);
    }
    const waterMat = new THREE.MeshStandardMaterial({
      color: '#1ba8c4',
      roughness: 0.2,
      metalness: 0.18,
      transparent: true,
      opacity: 0.92,
      flatShading: true,
    });
    this.waterMesh = new THREE.Mesh(waterGeo, waterMat);
    this.waterMesh.rotation.x = -Math.PI / 2;
    this.waterMesh.position.y = -3.2;
    this.waterMesh.receiveShadow = true;
    this.scene.add(this.waterMesh);

    // 2 cute drifting low-poly sailboats circling the outer ocean
    const hullMat = new THREE.MeshStandardMaterial({
      color: '#7c4a22',
      roughness: 0.85,
      flatShading: true,
    });
    const sailMat = new THREE.MeshStandardMaterial({
      color: '#fffbeb',
      roughness: 0.7,
      side: THREE.DoubleSide,
      flatShading: true,
    });
    for (let b = 0; b < 2; b++) {
      const boat = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.45, 2.6), hullMat);
      hull.castShadow = true;
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 2.1, 6), hullMat);
      mast.position.y = 1.1;
      const sail = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.7, 3), sailMat);
      sail.position.set(0, 1.15, 0.15);
      sail.scale.set(0.15, 1, 1);
      boat.add(hull, mast, sail);
      this.scene.add(boat);
      this.boats.push({
        group: boat,
        angle: b * Math.PI + 0.6,
        radius: 27 + b * 4,
        speed: 0.065 * (b === 0 ? 1 : -0.8),
      });
    }

    // 8 puffy low-poly clouds
    const cloudMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.9,
      flatShading: true,
    });
    const puffGeo = new THREE.DodecahedronGeometry(1.4, 0);
    for (let i = 0; i < 8; i++) {
      const grp = new THREE.Group();
      for (let p = 0; p < 3; p++) {
        const puff = new THREE.Mesh(puffGeo, cloudMat);
        puff.position.set((p - 1) * 1.5, p === 1 ? 0.5 : 0, (p % 2) * 0.4);
        puff.scale.setScalar(p === 1 ? 1.25 : 0.85);
        grp.add(puff);
      }
      grp.position.set(-45 + i * 13, 15 + (i % 3) * 3.5, -24 - (i % 4) * 8);
      this.scene.add(grp);
      this.clouds.push(grp);
    }
  }

  private buildIslandTerrain() {
    // 1. Main Fortress Plateau: exact top surface at y = 0, x in [-7.5, 7.5], z in [-6.5, 6.5]
    const grassGeo = new THREE.BoxGeometry(15, 0.8, 13);
    const grassMat = new THREE.MeshStandardMaterial({
      color: '#5cb85c',
      roughness: 0.85,
      flatShading: true,
    });
    this.grassMesh = new THREE.Mesh(grassGeo, grassMat);
    this.grassMesh.position.set(0, -0.4, 0);
    this.grassMesh.receiveShadow = true;
    this.scene.add(this.grassMesh);

    const cliffMat = new THREE.MeshStandardMaterial({
      color: '#8d745c',
      roughness: 0.92,
      flatShading: true,
    });

    // Tapered rocky base under fortress
    const baseRock = new THREE.Mesh(new THREE.BoxGeometry(14.2, 2.8, 12.2), cliffMat);
    baseRock.position.set(0, -2.2, 0);
    baseRock.receiveShadow = true;
    this.scene.add(baseRock);
    this.cliffMeshes.push(baseRock);

    const lowerRock = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 5.2, 2.2, 8), cliffMat);
    lowerRock.position.set(0, -3.9, 0);
    this.scene.add(lowerRock);
    this.cliffMeshes.push(lowerRock);

    // Physics static plateau collider: top face at exact y = 0
    const plateauBody = new CANNON.Body({
      mass: 0,
      material: this.defaultMat,
      shape: new CANNON.Box(new CANNON.Vec3(7.5, 1.5, 6.5)),
      position: new CANNON.Vec3(0, -1.5, 0),
    });
    this.world.addBody(plateauBody);
    this.plateauStaticBodies.push(plateauBody);

    // 2. Catapult Hill at z = 14.2
    const catTop = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.6, 5.4), grassMat);
    catTop.position.set(0, 0.2, 14.2);
    catTop.receiveShadow = true;
    this.scene.add(catTop);

    const catRock = new THREE.Mesh(new THREE.BoxGeometry(5.0, 3.6, 4.8), cliffMat);
    catRock.position.set(0, -1.9, 14.2);
    this.scene.add(catRock);
    this.cliffMeshes.push(catRock);

    // Decorative stepping stones bridging sea gap (purely visual)
    for (let i = 0; i < 3; i++) {
      const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 1.6, 6), cliffMat);
      stone.position.set((i % 2 === 0 ? -1 : 1) * 0.7, -2.8, 8.3 + i * 1.5);
      this.scene.add(stone);
      this.cliffMeshes.push(stone);
    }

    // Cozy miniature low-poly pine trees & rim rocks outside the castle zone
    const treePositions: [number, number][] = [
      [-6.5, -5.5],
      [6.5, -5.4],
      [-6.6, 5.2],
      [6.6, 5.3],
      [-6.7, 0.4],
      [6.7, -0.5],
    ];
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b4226', roughness: 0.9 });
    const leafMat = new THREE.MeshStandardMaterial({
      color: '#2d7a47',
      roughness: 0.85,
      flatShading: true,
    });

    for (const [tx, tz] of treePositions) {
      const tree = new THREE.Group();
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.6, 6), trunkMat);
      trunk.position.y = 0.3;
      trunk.castShadow = true;
      const cone1 = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.15, 6), leafMat);
      cone1.position.y = 1.05;
      cone1.castShadow = true;
      const cone2 = new THREE.Mesh(new THREE.ConeGeometry(0.45, 0.9, 6), leafMat);
      cone2.position.y = 1.65;
      cone2.castShadow = true;
      tree.add(trunk, cone1, cone2);
      tree.position.set(tx, 0, tz);
      this.scene.add(tree);
    }
  }

  private buildCatapult() {
    const root = new THREE.Group();
    root.position.set(CATAPULT_POS.x, 0.5, CATAPULT_POS.z);

    const woodMat = new THREE.MeshStandardMaterial({
      color: '#8c5327',
      roughness: 0.78,
      flatShading: true,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({
      color: '#5c3317',
      roughness: 0.85,
      flatShading: true,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: '#e6b84d',
      metalness: 0.6,
      roughness: 0.3,
    });

    // Base chassis rails
    const railGeo = new THREE.BoxGeometry(0.24, 0.24, 2.2);
    const leftRail = new THREE.Mesh(railGeo, woodMat);
    leftRail.position.set(-0.65, 0.35, 0);
    leftRail.castShadow = true;
    const rightRail = new THREE.Mesh(railGeo, woodMat);
    rightRail.position.set(0.65, 0.35, 0);
    rightRail.castShadow = true;

    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.22, 0.35), darkWoodMat);
    crossBar.position.set(0, 0.35, -0.55);
    crossBar.castShadow = true;

    // Uprights
    const uprightGeo = new THREE.BoxGeometry(0.22, 1.15, 0.25);
    const upL = new THREE.Mesh(uprightGeo, woodMat);
    upL.position.set(-0.65, 0.9, -0.35);
    upL.castShadow = true;
    const upR = new THREE.Mesh(uprightGeo, woodMat);
    upR.position.set(0.65, 0.9, -0.35);
    upR.castShadow = true;

    const topAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.6, 10), brassMat);
    topAxle.rotation.z = Math.PI / 2;
    topAxle.position.set(0, 1.35, -0.35);

    // 4 spoked wheels
    const wheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.16, 12);
    const wheelOffsets: [number, number][] = [
      [-0.82, -0.75],
      [0.82, -0.75],
      [-0.82, 0.75],
      [0.82, 0.75],
    ];
    for (const [wx, wz] of wheelOffsets) {
      const w = new THREE.Mesh(wheelGeo, darkWoodMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(wx, 0.35, wz);
      w.castShadow = true;
      root.add(w);
    }

    // Throwing arm pivoting from lower axle
    const arm = new THREE.Group();
    arm.position.set(0, 0.55, -0.2);

    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.85, 0.18), woodMat);
    beam.position.set(0, 0.85, 0);
    beam.castShadow = true;
    arm.add(beam);

    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.28, 12), darkWoodMat);
    cup.position.set(0, 1.75, 0);
    cup.castShadow = true;
    arm.add(cup);

    const preview = new THREE.Group();
    preview.position.set(0, 1.98, 0);
    arm.add(preview);

    root.add(leftRail, rightRail, crossBar, upL, upR, topAxle, arm);
    return { root, arm, preview };
  }

  private createProjectileMesh(kind: AmmoKind): THREE.Object3D {
    if (kind === 'boulder') {
      const m = new THREE.Mesh(
        new THREE.DodecahedronGeometry(0.44, 1),
        new THREE.MeshStandardMaterial({
          color: '#7a828c',
          roughness: 0.85,
          flatShading: true,
        })
      );
      m.castShadow = true;
      return m;
    }

    if (kind === 'cluster') {
      const grp = new THREE.Group();
      const core = new THREE.Mesh(
        new THREE.SphereGeometry(0.36, 14, 14),
        new THREE.MeshStandardMaterial({
          color: '#2563eb',
          metalness: 0.45,
          roughness: 0.3,
        })
      );
      core.castShadow = true;
      const band = new THREE.Mesh(
        new THREE.TorusGeometry(0.37, 0.06, 8, 20),
        new THREE.MeshStandardMaterial({ color: '#fbbf24', emissive: '#f59e0b', emissiveIntensity: 0.5 })
      );
      grp.add(core, band);
      return grp;
    }

    // Bomb
    const grp = new THREE.Group();
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(0.4, 16, 16),
      new THREE.MeshStandardMaterial({ color: '#1e293b', metalness: 0.6, roughness: 0.35 })
    );
    sphere.castShadow = true;
    const fuse = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.22, 8),
      new THREE.MeshStandardMaterial({ color: '#d97706' })
    );
    fuse.position.y = 0.44;
    const spark = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 8, 8),
      new THREE.MeshBasicMaterial({ color: '#ff5722' })
    );
    spark.position.y = 0.57;
    grp.add(sphere, fuse, spark);
    return grp;
  }

  private createBlockVisual(def: CastleBlockDef): THREE.Object3D {
    if (def.material === 'crown') {
      const grp = new THREE.Group();

      // Crimson royal cape/torso cone
      const cape = new THREE.Mesh(
        new THREE.ConeGeometry(0.32, 0.48, 10),
        new THREE.MeshStandardMaterial({ color: '#dc2626', roughness: 0.68, flatShading: true })
      );
      cape.position.y = -0.18;
      cape.castShadow = true;

      // White rounded Snoo-Knight head
      const whiteMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45 });
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 12), whiteMat);
      head.position.y = 0.08;
      head.castShadow = true;

      // Side ears
      const earGeo = new THREE.SphereGeometry(0.08, 8, 8);
      const earL = new THREE.Mesh(earGeo, whiteMat);
      earL.position.set(-0.27, 0.12, 0);
      const earR = new THREE.Mesh(earGeo, whiteMat);
      earR.position.set(0.27, 0.12, 0);

      // Glowing orange-red Snoo eyes (facing +Z toward catapult!)
      const eyeMat = new THREE.MeshBasicMaterial({ color: '#ff4500' });
      const eyeGeo = new THREE.SphereGeometry(0.045, 8, 8);
      const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
      eyeL.position.set(-0.1, 0.1, 0.24);
      const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
      eyeR.position.set(0.1, 0.1, 0.24);

      // Curved Snoo antenna + orange bobble
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.02, 0.02, 0.2, 6),
        whiteMat
      );
      stem.position.set(0.05, 0.42, -0.04);
      stem.rotation.z = -0.35;
      const bobble = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), eyeMat);
      bobble.position.set(0.1, 0.51, -0.04);

      // Multi-pronged gleaming Golden Crown perched on top
      const goldMat = new THREE.MeshStandardMaterial({
        color: '#facc15',
        emissive: '#ca8a04',
        emissiveIntensity: 0.38,
        metalness: 0.78,
        roughness: 0.2,
      });
      const crownBand = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.2, 0.12, 12), goldMat);
      crownBand.position.y = 0.33;
      crownBand.castShadow = true;

      const spikeGeo = new THREE.ConeGeometry(0.055, 0.13, 4);
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const spike = new THREE.Mesh(spikeGeo, goldMat);
        spike.position.set(Math.sin(a) * 0.17, 0.44, Math.cos(a) * 0.17);
        grp.add(spike);
      }

      const gem = new THREE.Mesh(
        new THREE.SphereGeometry(0.04, 8, 8),
        new THREE.MeshBasicMaterial({ color: '#ef4444' })
      );
      gem.position.set(0, 0.34, 0.21);

      grp.add(cape, head, earL, earR, eyeL, eyeR, stem, bobble, crownBand, gem);
      return grp;
    }

    if (def.material === 'tnt') {
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(def.sx, def.sy, def.sz),
        new THREE.MeshStandardMaterial({
          map: this.tntTex,
          roughness: 0.65,
        })
      );
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    }

    const isStone = def.material === 'stone';
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(def.sx, def.sy, def.sz),
      new THREE.MeshStandardMaterial({
        map: isStone ? this.stoneTex : this.woodTex,
        roughness: isStone ? 0.85 : 0.7,
        metalness: isStone ? 0.05 : 0.02,
      })
    );
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  public applyTheme(themeId: SkyThemeId) {
    const t = SKY_THEMES[themeId];
    if (this.skyMat) {
      (this.skyMat.uniforms['topColor']!.value as THREE.Color).set(t.skyTop);
      (this.skyMat.uniforms['bottomColor']!.value as THREE.Color).set(t.skyHorizon);
    }
    this.scene.fog = new THREE.FogExp2(t.fogColor, 0.01);
    this.sunLight.color.set(t.sunColor);
    this.hemiLight.color.set(t.ambientColor);
    if (this.waterMesh) {
      (this.waterMesh.material as THREE.MeshStandardMaterial).color.set(t.waterColor);
    }
    if (this.grassMesh) {
      (this.grassMesh.material as THREE.MeshStandardMaterial).color.set(t.grassColor);
    }
    for (const cm of this.cliffMeshes) {
      (cm.material as THREE.MeshStandardMaterial).color.set(t.cliffColor);
    }
  }

  public loadCastle(castle: CastleDef) {
    this.castle = castle;
    this.applyTheme(castle.theme);
    this.clearDynamicEntities();

    this.crownsClaimed = 0;
    this.crownsTotal = castle.blocks.filter((b) => b.material === 'crown').length;
    this.destructionPct = 0;
    this.shotFlying = false;
    this.activeClusterShot = false;
    this.settleTimer = 0;

    for (const def of castle.blocks) {
      this.spawnCastleBlock(def);
    }

    // Attach fluttering pennant flags to the top 2 highest non-crown lintels/blocks
    const topBlocks = [...this.blocks]
      .filter((b) => b.def.material !== 'crown' && b.def.material !== 'tnt')
      .sort((a, b) => b.def.y + b.def.sy / 2 - (a.def.y + a.def.sy / 2))
      .slice(0, 2);

    const poleMat = new THREE.MeshStandardMaterial({ color: '#5c3317', roughness: 0.85 });
    const flagColors = ['#dc2626', '#f59e0b'];
    topBlocks.forEach((blk, idx) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.05, 6), poleMat);
      pole.position.set(blk.def.sx * 0.25, blk.def.sy / 2 + 0.52, 0);
      pole.castShadow = true;

      const flagGeo = new THREE.ConeGeometry(0.28, 0.65, 3);
      flagGeo.rotateZ(-Math.PI / 2);
      flagGeo.translate(0.32, 0, 0);
      const flag = new THREE.Mesh(
        flagGeo,
        new THREE.MeshStandardMaterial({
          color: flagColors[idx % flagColors.length]!,
          roughness: 0.65,
          side: THREE.DoubleSide,
          flatShading: true,
        })
      );
      flag.position.set(0, 0.34, 0);
      pole.add(flag);
      blk.mesh.add(pole);
      this.pennants.push(flag);
    });

    this.emitState();
    this.updateArcPreview();
  }

  private spawnCastleBlock(def: CastleBlockDef) {
    const mesh = this.createBlockVisual(def);
    mesh.position.set(def.x, def.y, def.z);
    this.castleGroup.add(mesh);

    const mass =
      def.material === 'stone'
        ? 4.8
        : def.material === 'wood'
          ? 1.9
          : def.material === 'tnt'
            ? 1.6
            : 0.95;

    const body = new CANNON.Body({
      mass,
      material: this.defaultMat,
      shape: new CANNON.Box(new CANNON.Vec3(def.sx / 2, def.sy / 2, def.sz / 2)),
      position: new CANNON.Vec3(def.x, def.y, def.z),
      linearDamping: 0.08,
      angularDamping: 0.12,
      sleepSpeedLimit: 0.25,
      sleepTimeLimit: 0.35,
    });

    // Critical stability guarantee: castles never wobble or self-collapse before the first shot!
    body.sleep();

    const entity: BlockEntity = {
      def,
      mesh,
      body,
      spawnPos: new THREE.Vector3(def.x, def.y, def.z),
      claimed: false,
      detonated: false,
      splashed: false,
      displaced: false,
    };

    body.addEventListener('collide', (evt: { body: CANNON.Body; contact: CANNON.ContactEquation }) => {
      const relVel = Math.abs(evt.contact.getImpactVelocityAlongNormal());
      if (relVel > 1.8) {
        siegeAudio.playImpact(def.material, relVel);
      }
      if (relVel > 3.6 && (def.material === 'wood' || def.material === 'stone')) {
        const nowMs = performance.now();
        if (nowMs - this.lastSplinterMs > 120) {
          this.lastSplinterMs = nowMs;
          this.spawnBurst(
            new THREE.Vector3(body.position.x, body.position.y, body.position.z),
            def.material === 'stone' ? '#94a3b8' : '#c88442',
            5,
            5.5
          );
        }
      }
      if (def.material === 'tnt' && !entity.detonated && relVel > 3.7) {
        this.detonateAt(new THREE.Vector3(body.position.x, body.position.y, body.position.z), 3.6, 24);
        entity.detonated = true;
      }
      if (def.material === 'crown' && !entity.claimed && relVel > 4.7) {
        this.claimCrown(entity);
      }
    });

    this.world.addBody(body);
    this.blocks.push(entity);
  }

  private clearDynamicEntities() {
    this.pennants = [];
    for (const b of this.blocks) {
      this.castleGroup.remove(b.mesh);
      this.world.removeBody(b.body);
    }
    this.blocks = [];
    for (const p of this.projectiles) {
      this.scene.remove(p.mesh);
      this.world.removeBody(p.body);
    }
    this.projectiles = [];
    for (const pt of this.particles) {
      this.scene.remove(pt.mesh);
    }
    this.particles = [];
    for (const sw of this.shockwaves) {
      this.scene.remove(sw.mesh);
    }
    this.shockwaves = [];
  }

  public setAim(shot: ShotRecord, showGuide = true) {
    this.currentAim = {
      ammo: shot.ammo,
      yaw: Math.max(-0.58, Math.min(0.58, shot.yaw)),
      pitch: Math.max(0.16, Math.min(0.84, shot.pitch)),
      power: Math.max(0.35, Math.min(1.0, shot.power)),
    };
    this.showAimGuide = showGuide;
    this.updateCatapultVisuals();
    this.updateArcPreview();
  }

  private updateCatapultVisuals() {
    this.catapultGroup.rotation.y = -this.currentAim.yaw;
    if (this.armWhipAnim <= 0) {
      this.catapultArmGroup.rotation.x = 0.25 + (this.currentAim.power - 0.35) * 0.85;
    }

    // Refresh loaded ammo preview inside catapult cup
    while (this.loadedPreviewGroup.children.length > 0) {
      this.loadedPreviewGroup.remove(this.loadedPreviewGroup.children[0]!);
    }
    if (!this.shotFlying && this.showAimGuide && !this.architectMode) {
      const ammoMesh = this.createProjectileMesh(this.currentAim.ammo);
      ammoMesh.scale.setScalar(0.82);
      this.loadedPreviewGroup.add(ammoMesh);
    }
  }

  private updateArcPreview() {
    if (!this.showAimGuide || this.shotFlying || this.architectMode) {
      this.arcDots.forEach((d) => {
        d.visible = false;
      });
      this.reticleGroup.visible = false;
      if (this.lastAimTarget !== null) {
        this.lastAimTarget = null;
        this.callbacks.onAimTarget?.(null);
      }
      return;
    }

    const v0 = launchVelocityFromShot(this.currentAim);
    let reticlePos: THREE.Vector3 | null = null;
    let hitTarget: BlockMaterial | 'ground' | 'water' | null = null;
    let hitFound = false;

    for (let i = 0; i < this.arcDots.length; i++) {
      const dot = this.arcDots[i]!;
      if (hitFound) {
        dot.visible = false;
        continue;
      }

      const t = (i + 1) * 0.055;
      const x = CATAPULT_POS.x + v0.x * t;
      const y = CATAPULT_POS.y + v0.y * t + 0.5 * GRAVITY_Y * t * t;
      const z = CATAPULT_POS.z + v0.z * t;

      if (y < -0.5) {
        dot.visible = false;
        hitTarget = 'water';
        hitFound = true;
        continue;
      }

      // Check intersection against active unclaimed castle blocks
      for (const b of this.blocks) {
        if (b.claimed) continue;
        const bx = b.body.position.x;
        const by = b.body.position.y;
        const bz = b.body.position.z;
        if (
          Math.abs(x - bx) <= b.def.sx / 2 + 0.32 &&
          Math.abs(y - by) <= b.def.sy / 2 + 0.32 &&
          Math.abs(z - bz) <= b.def.sz / 2 + 0.32
        ) {
          reticlePos = new THREE.Vector3(x, y, z);
          hitTarget = b.def.material;
          hitFound = true;
          break;
        }
      }

      if (!hitFound && y <= 0.15 && Math.abs(x) <= 7.5 && Math.abs(z) <= 6.5) {
        reticlePos = new THREE.Vector3(x, 0.08, z);
        hitTarget = 'ground';
        hitFound = true;
      }

      dot.visible = !hitFound;
      if (dot.visible) {
        dot.position.set(x, y, z);
      }
    }

    if (!hitFound) {
      hitTarget = 'water';
    }

    if (reticlePos) {
      const colorHex =
        hitTarget === 'tnt'
          ? '#ff2e00'
          : hitTarget === 'crown'
            ? '#facc15'
            : hitTarget === 'wood' || hitTarget === 'stone'
              ? '#ff7a29'
              : '#ffffff';

      this.reticleGroup.visible = true;
      this.reticleGroup.position.copy(reticlePos);
      this.reticleGroup.lookAt(this.camera.position);
      this.reticleRingMat.color.set(colorHex);
      this.reticleHaloMat.color.set(colorHex);
      this.reticleDotMat.color.set(hitTarget === 'ground' ? '#fde68a' : '#ffffff');
    } else {
      this.reticleGroup.visible = false;
    }

    if (hitTarget !== this.lastAimTarget) {
      this.lastAimTarget = hitTarget;
      this.callbacks.onAimTarget?.(hitTarget);
    }
  }

  public fire(shot: ShotRecord) {
    this.setAim(shot, false);
    this.orbitMode = false;
    this.armWhipAnim = 1.0;
    siegeAudio.playCatapultFire();

    // Wake all castle blocks smoothly right as impact approaches or immediately if needed
    const v0 = launchVelocityFromShot(shot);
    const radius = shot.ammo === 'boulder' ? 0.45 : 0.38;
    const mass = shot.ammo === 'boulder' ? 6.5 : 3.2;

    const body = new CANNON.Body({
      mass,
      material: this.defaultMat,
      shape: new CANNON.Sphere(radius),
      position: new CANNON.Vec3(CATAPULT_POS.x, CATAPULT_POS.y, CATAPULT_POS.z),
      velocity: new CANNON.Vec3(v0.x, v0.y, v0.z),
      linearDamping: 0.01,
    });

    const mesh = this.createProjectileMesh(shot.ammo);
    mesh.position.set(CATAPULT_POS.x, CATAPULT_POS.y, CATAPULT_POS.z);

    const proj: ProjectileEntity = {
      kind: shot.ammo,
      mesh,
      body,
      age: 0,
      detonated: false,
    };

    body.addEventListener('collide', () => {
      // Wake castle cleanly on any projectile impact
      for (const b of this.blocks) b.body.wakeUp();

      if (proj.kind === 'bomb' && !proj.detonated) {
        proj.detonated = true;
        this.detonateAt(new THREE.Vector3(body.position.x, body.position.y, body.position.z), 3.6, 22);
        this.cameraShake = 0.65;
        this.slowMoTimer = 0.35;
      } else {
        this.cameraShake = Math.max(this.cameraShake, 0.22);
      }
    });

    this.scene.add(mesh);
    this.world.addBody(body);
    this.projectiles.push(proj);

    this.shotFlying = true;
    this.activeClusterShot = shot.ammo === 'cluster';
    this.shotStartTime = performance.now();
    this.settleTimer = 0;
    this.emitState();
  }

  public triggerMidAirSplit(): number | null {
    if (!this.shotFlying || !this.activeClusterShot) return null;
    const main = this.projectiles.find((p) => p.kind === 'cluster' && !p.isSubCluster);
    if (!main) return null;

    this.activeClusterShot = false;
    const splitAtSec = Math.round(((performance.now() - this.shotStartTime) / 1000) * 100) / 100;
    const pos = main.body.position;
    const vel = main.body.velocity;

    siegeAudio.playSplit();
    this.spawnBurst(new THREE.Vector3(pos.x, pos.y, pos.z), '#fbbf24', 18, 7);
    this.callbacks.onEventPopup?.('⚡ SPLIT ×3!', 'blue');

    // Spawn 2 additional flanking iron balls fanning out horizontally
    for (const spreadX of [-6.2, 6.2]) {
      const subBody = new CANNON.Body({
        mass: 2.8,
        material: this.defaultMat,
        shape: new CANNON.Sphere(0.32),
        position: new CANNON.Vec3(pos.x + (spreadX > 0 ? 0.45 : -0.45), pos.y, pos.z),
        velocity: new CANNON.Vec3(vel.x + spreadX, vel.y + 1.2, vel.z),
        linearDamping: 0.01,
      });
      subBody.addEventListener('collide', () => {
        for (const b of this.blocks) b.body.wakeUp();
      });
      const subMesh = this.createProjectileMesh('cluster');
      subMesh.scale.setScalar(0.8);
      this.scene.add(subMesh);
      this.world.addBody(subBody);
      this.projectiles.push({
        kind: 'cluster',
        mesh: subMesh,
        body: subBody,
        age: 0,
        detonated: false,
        isSubCluster: true,
      });
    }

    this.emitState();
    return splitAtSec;
  }

  private detonateAt(center: THREE.Vector3, radius: number, force: number) {
    siegeAudio.playExplosion();
    this.cameraShake = Math.max(this.cameraShake, 0.72);
    this.slowMoTimer = Math.max(this.slowMoTimer, 0.35);

    this.explosionLight.position.copy(center);
    this.explosionLight.intensity = 24;
    this.callbacks.onEventPopup?.('💥 KABOOM!', 'red');

    // Visual expanding shockwave sphere
    const sw = new THREE.Mesh(
      new THREE.SphereGeometry(1, 20, 20),
      new THREE.MeshBasicMaterial({
        color: '#ff6b35',
        transparent: true,
        opacity: 0.65,
      })
    );
    sw.position.copy(center);
    this.scene.add(sw);
    this.shockwaves.push({ mesh: sw, life: 0.42, maxLife: 0.42, maxScale: radius * 0.9 });

    this.spawnBurst(center, '#ff5722', 26, 12);
    this.spawnBurst(center, '#fde047', 16, 9);

    // Rising dark smoke puffs
    const smokeGeo = new THREE.SphereGeometry(0.32, 8, 8);
    const smokeMat = new THREE.MeshBasicMaterial({
      color: '#334155',
      transparent: true,
      opacity: 0.68,
    });
    for (let i = 0; i < 10; i++) {
      const m = new THREE.Mesh(smokeGeo, smokeMat);
      m.position.set(
        center.x + (Math.random() - 0.5) * 1.4,
        center.y + Math.random() * 0.8,
        center.z + (Math.random() - 0.5) * 1.4
      );
      this.scene.add(m);
      this.particles.push({
        mesh: m,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 2.2,
          2.0 + Math.random() * 2.2,
          (Math.random() - 0.5) * 2.2
        ),
        life: 0.85 + Math.random() * 0.5,
        maxLife: 1.35,
        gravity: 1.5,
      });
    }

    // Blast all rigid bodies within radius
    for (const b of this.blocks) {
      const bp = new THREE.Vector3(b.body.position.x, b.body.position.y, b.body.position.z);
      const diff = bp.clone().sub(center);
      const dist = diff.length();
      if (dist <= radius) {
        b.body.wakeUp();
        const falloff = 1 - dist / radius;
        const dir = dist > 0.05 ? diff.normalize() : new THREE.Vector3(0, 1, 0);
        dir.y = Math.max(0.32, dir.y + 0.38);
        dir.normalize();
        const massScale = Math.min(1.0, (b.body.mass + 1.2) / 3.5);
        const impulse = dir.multiplyScalar(force * falloff * massScale);
        b.body.applyImpulse(new CANNON.Vec3(impulse.x, impulse.y, impulse.z));

        if (b.def.material === 'tnt' && !b.detonated && dist <= radius * 0.85) {
          b.detonated = true;
          setTimeout(() => {
            if (!this.disposed) {
              this.detonateAt(
                new THREE.Vector3(b.body.position.x, b.body.position.y, b.body.position.z),
                3.6,
                24
              );
            }
          }, 90);
        }
        if (b.def.material === 'crown' && !b.claimed && falloff > 0.62) {
          this.claimCrown(b);
        }
      }
    }
  }

  private claimCrown(entity: BlockEntity) {
    if (entity.claimed) return;
    entity.claimed = true;
    this.crownsClaimed++;
    siegeAudio.playCrown(this.crownsClaimed);
    const pos = new THREE.Vector3(
      entity.body.position.x,
      entity.body.position.y,
      entity.body.position.z
    );
    this.spawnBurst(pos, '#fde047', 22, 10);
    this.callbacks.onEventPopup?.('👑 +500 CROWN!', 'gold');
    entity.mesh.visible = false;
    entity.body.collisionResponse = false;
    entity.body.mass = 0;
    entity.body.updateMassProperties();
    entity.body.velocity.set(0, 0, 0);
    this.emitState();
  }

  private spawnBurst(origin: THREE.Vector3, color: string, count: number, speed: number) {
    const geo = new THREE.DodecahedronGeometry(0.16, 0);
    const mat = new THREE.MeshBasicMaterial({ color });
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(origin);
      this.scene.add(m);
      const vel = new THREE.Vector3(
        (Math.random() - 0.5) * 2,
        Math.random() * 1.4 + 0.2,
        (Math.random() - 0.5) * 2
      )
        .normalize()
        .multiplyScalar(speed * (0.45 + Math.random() * 0.75));
      this.particles.push({
        mesh: m,
        vel,
        life: 0.55 + Math.random() * 0.45,
        maxLife: 1.0,
        gravity: -16,
      });
    }
  }

  public setOrbitMode(enabled: boolean) {
    this.orbitMode = enabled;
  }

  public setAutoTurntable(enabled: boolean) {
    this.autoTurntable = enabled;
    this.orbitMode = enabled;
    this.showAimGuide = !enabled;
    this.updateCatapultVisuals();
    this.updateArcPreview();
  }

  public forceSettle() {
    if (!this.shotFlying) return;
    this.shotFlying = false;
    this.activeClusterShot = false;
    this.showAimGuide = true;
    this.updateCatapultVisuals();
    this.updateArcPreview();
    this.emitState();
    this.callbacks.onShotSettled?.({
      crownsClaimed: this.crownsClaimed,
      crownsTotal: this.crownsTotal,
      destructionPct: this.destructionPct,
    });
  }

  public orbitBy(dx: number, dy: number) {
    this.orbitAzimuth -= dx * 0.008;
    this.orbitElevation = Math.max(0.16, Math.min(1.18, this.orbitElevation + dy * 0.006));
  }

  public setArchitectMode(enabled: boolean, blocks?: CastleBlockDef[], theme?: SkyThemeId) {
    this.architectMode = enabled;
    this.shotFlying = false;
    this.activeClusterShot = false;
    this.settleTimer = 0;
    this.slowMoTimer = 0;
    this.architectGhost.visible = enabled && this.architectTool !== 'erase';
    if (enabled && blocks) {
      this.architectBlocks = [...blocks];
      this.loadCastle({
        id: 'architect-draft',
        name: 'Custom Citadel',
        subtitle: 'Architect Studio',
        theme: theme ?? 'sunlit-meadow',
        ammoLoadout: ['boulder', 'cluster', 'bomb'],
        blocks: this.architectBlocks,
        crownCount: this.architectBlocks.filter((b) => b.material === 'crown').length,
      });
    }
    this.emitState();
    this.updateArcPreview();
  }

  public setArchitectTool(tool: ArchitectTool) {
    this.architectTool = tool;
    if (!this.architectMode || tool === 'erase') {
      this.architectGhost.visible = false;
      return;
    }
    this.architectGhost.visible = true;
    const dims = this.toolDims(tool);
    this.architectGhost.scale.set(dims.sx, dims.sy, dims.sz);
    const colorMap: Record<Exclude<ArchitectTool, 'erase'>, string> = {
      wood: '#c98a4b',
      plank: '#d59352',
      stone: '#94a3b8',
      tnt: '#ef4444',
      crown: '#facc15',
    };
    (this.architectGhost.material as THREE.MeshBasicMaterial).color.set(colorMap[tool]);
  }

  private toolDims(tool: Exclude<ArchitectTool, 'erase'>): { sx: number; sy: number; sz: number } {
    if (tool === 'wood') return { sx: 0.75, sy: 2.0, sz: 0.85 };
    if (tool === 'plank') return { sx: 3.0, sy: 0.48, sz: 0.9 };
    if (tool === 'stone') return { sx: 1.8, sy: 0.9, sz: 0.95 };
    if (tool === 'tnt') return { sx: 0.95, sy: 1.05, sz: 0.95 };
    return { sx: 0.85, sy: 0.85, sz: 0.85 };
  }

  private findPlankBridgeSnap(
    refX: number,
    refZ: number,
    refTopY?: number
  ): { x: number; y: number; z: number } | null {
    const supports = this.architectBlocks.filter(
      (b) => (b.material === 'wood' || b.material === 'stone') && Math.abs(b.z - refZ) < 0.85
    );
    let best: { x: number; y: number; z: number; dist: number } | null = null;
    for (let i = 0; i < supports.length; i++) {
      const a = supports[i]!;
      const aTop = a.y + a.sy / 2;
      if (refTopY !== undefined && Math.abs(aTop - refTopY) > 0.18) continue;
      for (let j = i + 1; j < supports.length; j++) {
        const b = supports[j]!;
        if (Math.abs(a.z - b.z) > 0.45) continue;
        const span = Math.abs(a.x - b.x);
        if (span < 1.1 || span > 3.6) continue;
        const bTop = b.y + b.sy / 2;
        if (Math.abs(aTop - bTop) > 0.18) continue;

        const midX = Math.round(((a.x + b.x) / 2) * 100) / 100;
        const midZ = Math.round(((a.z + b.z) / 2) * 100) / 100;
        const bridgeY = Math.round(Math.max(aTop, bTop) * 100) / 100;
        const alreadyBridged = this.architectBlocks.some(
          (blk) =>
            Math.abs(blk.x - midX) < 0.35 &&
            Math.abs(blk.z - midZ) < 0.35 &&
            Math.abs(blk.y - blk.sy / 2 - bridgeY) < 0.15
        );
        if (alreadyBridged) continue;

        const dist = Math.hypot(midX - refX, midZ - refZ);
        if (dist <= 2.2 && (!best || dist < best.dist)) {
          best = { x: midX, y: bridgeY, z: midZ, dist };
        }
      }
    }
    return best ? { x: best.x, y: best.y, z: best.z } : null;
  }

  private getSnapPlacement(ndcX: number, ndcY: number): { x: number; y: number; z: number } | null {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    // 1. Raycast existing placed blocks first — snap cleanly onto block top-face center (or bridge 2 pillars for Plank!)
    const blockHits = this.raycaster.intersectObjects(this.castleGroup.children, true);
    if (blockHits.length > 0) {
      let obj: THREE.Object3D | null = blockHits[0]!.object;
      while (obj && obj.parent !== this.castleGroup) obj = obj.parent;
      const hitBlock = this.blocks.find((b) => b.mesh === obj);
      if (hitBlock) {
        const bx = hitBlock.def.x;
        const bz = hitBlock.def.z;
        let topY = hitBlock.def.y + hitBlock.def.sy / 2;
        for (const b of this.architectBlocks) {
          if (
            Math.abs(b.x - bx) < 0.05 &&
            Math.abs(b.z - bz) < 0.05 &&
            b.y - b.sy / 2 >= hitBlock.def.y - 0.01
          ) {
            topY = Math.max(topY, b.y + b.sy / 2);
          }
        }
        if (this.architectTool === 'plank') {
          const bridge = this.findPlankBridgeSnap(bx, bz, topY);
          if (bridge) return bridge;
        }
        return {
          x: Math.round(bx * 100) / 100,
          y: Math.round(topY * 100) / 100,
          z: Math.round(bz * 100) / 100,
        };
      }
    }

    // 2. Empty island ground — check bridge midpoint first for Plank, otherwise snap to 1.0-unit ground grid
    const hit = new THREE.Vector3();
    if (!this.raycaster.ray.intersectPlane(this.plateauPlane, hit)) return null;
    if (Math.abs(hit.x) > 6.4 || Math.abs(hit.z) > 5.4) return null;

    if (this.architectTool === 'plank') {
      const bridge = this.findPlankBridgeSnap(hit.x, hit.z);
      if (bridge) return bridge;
    }

    const gx = Math.round(hit.x);
    const gz = Math.round(hit.z);
    if (Math.abs(gx) > 6 || Math.abs(gz) > 5) return null;

    let topY = 0;
    for (const b of this.architectBlocks) {
      if (
        Math.abs(b.x - gx) < Math.max(0.55, b.sx / 2 + 0.05) &&
        Math.abs(b.z - gz) < Math.max(0.55, b.sz / 2 + 0.05)
      ) {
        topY = Math.max(topY, b.y + b.sy / 2);
      }
    }

    return { x: gx, y: Math.round(topY * 100) / 100, z: gz };
  }

  public hoverArchitect(clientX: number, clientY: number) {
    if (!this.architectMode || this.architectTool === 'erase') return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;
    const snap = this.getSnapPlacement(ndcX, ndcY);
    if (!snap) {
      this.architectGhost.visible = false;
      return;
    }
    const dims = this.toolDims(this.architectTool);
    this.architectGhost.visible = true;
    this.architectGhost.scale.set(dims.sx, dims.sy, dims.sz);
    this.architectGhost.position.set(snap.x, snap.y + dims.sy / 2, snap.z);
  }

  public tapArchitect(clientX: number, clientY: number) {
    if (!this.architectMode) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    if (this.architectTool === 'erase') {
      this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
      const hits = this.raycaster.intersectObjects(this.castleGroup.children, true);
      if (hits.length > 0) {
        let obj: THREE.Object3D | null = hits[0]!.object;
        while (obj && obj.parent !== this.castleGroup) obj = obj.parent;
        const found = this.blocks.find((b) => b.mesh === obj);
        if (found) {
          this.architectBlocks = this.architectBlocks.filter((b) => b.id !== found.def.id);
          this.loadCastle({
            id: 'architect-draft',
            name: 'Custom Citadel',
            subtitle: 'Architect Studio',
            theme: this.castle?.theme ?? 'sunlit-meadow',
            ammoLoadout: ['boulder', 'cluster', 'bomb'],
            blocks: this.architectBlocks,
            crownCount: this.architectBlocks.filter((b) => b.material === 'crown').length,
          });
          this.callbacks.onArchitectPlace?.(this.architectBlocks);
        }
      }
      return;
    }

    if (this.architectBlocks.length >= 45) return;
    const snap = this.getSnapPlacement(ndcX, ndcY);
    if (!snap) return;

    const dims = this.toolDims(this.architectTool);
    const material: BlockMaterial = this.architectTool === 'plank' ? 'wood' : this.architectTool;
    const nextBlock: CastleBlockDef = {
      id: `u-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      material,
      x: snap.x,
      y: Math.round((snap.y + dims.sy / 2) * 100) / 100,
      z: snap.z,
      sx: dims.sx,
      sy: dims.sy,
      sz: dims.sz,
    };
    this.architectBlocks = [...this.architectBlocks, nextBlock];
    this.spawnCastleBlock(nextBlock);
    this.crownsTotal = this.architectBlocks.filter((b) => b.material === 'crown').length;
    this.emitState();
    this.callbacks.onArchitectPlace?.(this.architectBlocks);
    this.hoverArchitect(clientX, clientY);
  }

  public undoArchitectBlock() {
    if (!this.architectMode || this.architectBlocks.length === 0) return;
    this.architectBlocks = this.architectBlocks.slice(0, -1);
    this.loadCastle({
      id: 'architect-draft',
      name: 'Custom Citadel',
      subtitle: 'Architect Studio',
      theme: this.castle?.theme ?? 'sunlit-meadow',
      ammoLoadout: ['boulder', 'cluster', 'bomb'],
      blocks: this.architectBlocks,
      crownCount: this.architectBlocks.filter((b) => b.material === 'crown').length,
    });
    this.callbacks.onArchitectPlace?.(this.architectBlocks);
  }

  private emitState() {
    this.callbacks.onStateChange?.({
      crownsClaimed: this.crownsClaimed,
      crownsTotal: this.crownsTotal,
      destructionPct: this.destructionPct,
      projectileFlying: this.shotFlying,
      canSplit: this.shotFlying && this.activeClusterShot,
    });
  }

  private startLoop() {
    let prev = performance.now();
    const tick = (now: number) => {
      if (this.disposed) return;
      const rawDt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const timeSec = now / 1000;

      // Slow-motion epic impact juice
      let timeScale = 1.0;
      if (this.slowMoTimer > 0) {
        this.slowMoTimer = Math.max(0, this.slowMoTimer - rawDt);
        timeScale = 0.28;
      }
      const simDt = rawDt * timeScale;

      // Step physics (paused during Architect edit mode so placed blocks stay rock-solid!)
      if (!this.architectMode) {
        this.world.step(1 / 60, simDt, 3);
      }

      // Drifting clouds
      for (let i = 0; i < this.clouds.length; i++) {
        const c = this.clouds[i]!;
        c.position.x += rawDt * (0.45 + (i % 3) * 0.15);
        if (c.position.x > 65) c.position.x = -65;
      }

      // Animated ocean wave ripples
      if (this.waterMesh && this.waterBaseZ) {
        const posAttr = this.waterMesh.geometry.attributes['position'] as THREE.BufferAttribute;
        for (let i = 0; i < posAttr.count; i++) {
          const wx = posAttr.getX(i);
          const wy = posAttr.getY(i);
          const baseZ = this.waterBaseZ[i] ?? 0;
          posAttr.setZ(
            i,
            baseZ + Math.sin(wx * 0.16 + timeSec * 1.4) * 0.1 + Math.cos(wy * 0.18 + timeSec * 1.1) * 0.08
          );
        }
        posAttr.needsUpdate = true;
      }

      // Drifting low-poly sailboats
      for (let i = 0; i < this.boats.length; i++) {
        const bt = this.boats[i]!;
        bt.angle += rawDt * bt.speed;
        bt.group.position.set(
          Math.cos(bt.angle) * bt.radius,
          -3.05 + Math.sin(timeSec * 2 + i * 2) * 0.08,
          Math.sin(bt.angle) * bt.radius
        );
        bt.group.rotation.y = -bt.angle + (bt.speed > 0 ? Math.PI : 0);
        bt.group.rotation.z = Math.sin(timeSec * 1.8 + i) * 0.05;
      }

      // Fluttering castle pennants
      for (let i = 0; i < this.pennants.length; i++) {
        this.pennants[i]!.rotation.y = Math.sin(timeSec * 6 + i * 1.3) * 0.28;
      }

      // Smoothly decay explosion point light flash
      if (this.explosionLight.intensity > 0.05) {
        this.explosionLight.intensity = Math.max(0, this.explosionLight.intensity - rawDt * 48);
      } else {
        this.explosionLight.intensity = 0;
      }

      // Whip catapult arm smoothly when fired
      if (this.armWhipAnim > 0) {
        this.armWhipAnim = Math.max(0, this.armWhipAnim - rawDt * 3.6);
        this.catapultArmGroup.rotation.x = -0.65 * Math.sin(this.armWhipAnim * Math.PI * 0.5);
      }

      // Sync blocks & detect crown claims / ocean splashes / destruction %
      if (this.architectMode) {
        // Keep placed blocks rock-solid at their exact grid positions during edit mode
        for (const b of this.blocks) {
          if (b.def.material === 'crown') {
            b.mesh.rotation.y += rawDt * 1.8;
          }
        }
      } else {
        let displacedCount = 0;
        const nonCrownTotal = Math.max(
          1,
          this.blocks.filter((b) => b.def.material !== 'crown').length
        );

        for (const b of this.blocks) {
          b.mesh.position.set(b.body.position.x, b.body.position.y, b.body.position.z);
          b.mesh.quaternion.set(
            b.body.quaternion.x,
            b.body.quaternion.y,
            b.body.quaternion.z,
            b.body.quaternion.w
          );

          const distFromSpawn = b.mesh.position.distanceTo(b.spawnPos);
          if (b.def.material !== 'crown' && (distFromSpawn > 1.0 || b.mesh.position.y < -0.5)) {
            b.displaced = true;
          }
          if (b.displaced) displacedCount++;

          if (b.def.material === 'crown') {
            b.mesh.rotation.y += rawDt * 1.8;
            if (!b.claimed) {
              b.mesh.position.y += Math.sin(timeSec * 3.5 + b.spawnPos.x) * 0.05;
            }
            if (!b.claimed && (distFromSpawn > 2.0 || b.mesh.position.y < -0.5)) {
              this.claimCrown(b);
            }
          }

          // Ocean splash when falling into water
          if (!b.splashed && b.body.position.y < -2.8) {
            b.splashed = true;
            siegeAudio.playSplash();
            this.spawnBurst(
              new THREE.Vector3(b.body.position.x, -3.0, b.body.position.z),
              '#e0f7fa',
              12,
              7.5
            );
          }
        }

        const nextDestruct = Math.min(100, Math.round((displacedCount / nonCrownTotal) * 100));
        if (nextDestruct !== this.destructionPct) {
          this.destructionPct = nextDestruct;
          this.emitState();
        }
      }

      // Sync projectiles & check settle
      for (const p of this.projectiles) {
        p.age += rawDt;
        p.mesh.position.set(p.body.position.x, p.body.position.y, p.body.position.z);
        p.mesh.quaternion.set(
          p.body.quaternion.x,
          p.body.quaternion.y,
          p.body.quaternion.z,
          p.body.quaternion.w
        );
      }

      // Leave faint white contrail puffs behind flying projectiles
      if (this.shotFlying && now - this.lastTrailDotTime > 45) {
        this.lastTrailDotTime = now;
        for (const p of this.projectiles) {
          if (p.age < 2.2 && p.body.velocity.length() > 4) {
            const puff = new THREE.Mesh(
              new THREE.SphereGeometry(0.11, 6, 6),
              new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.7 })
            );
            puff.position.copy(p.mesh.position);
            this.scene.add(puff);
            this.particles.push({
              mesh: puff,
              vel: new THREE.Vector3(0, 0.3, 0),
              life: 0.55,
              maxLife: 0.55,
              gravity: 0,
            });
          }
        }
      }

      if (this.shotFlying) {
        const elapsed = (now - this.shotStartTime) / 1000;
        const movingFast =
          this.projectiles.some((p) => p.body.velocity.length() > 2.0 && p.body.position.y > -4) ||
          this.blocks.some((b) => !b.claimed && b.body.velocity.length() > 1.3 && b.body.position.y > -4);

        if (elapsed > 1.1 && (!movingFast || elapsed > 5.2)) {
          this.settleTimer += rawDt;
          if (this.settleTimer > 0.75 || elapsed > 5.2) {
            this.shotFlying = false;
            this.activeClusterShot = false;
            this.showAimGuide = true;
            this.updateCatapultVisuals();
            this.updateArcPreview();
            this.emitState();
            this.callbacks.onShotSettled?.({
              crownsClaimed: this.crownsClaimed,
              crownsTotal: this.crownsTotal,
              destructionPct: this.destructionPct,
            });
          }
        } else {
          this.settleTimer = 0;
        }
      }

      // Advance particles & shockwaves
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const pt = this.particles[i]!;
        pt.life -= rawDt;
        if (pt.life <= 0) {
          this.scene.remove(pt.mesh);
          this.particles.splice(i, 1);
          continue;
        }
        pt.vel.y += pt.gravity * rawDt;
        pt.mesh.position.addScaledVector(pt.vel, rawDt);
        const s = Math.max(0.05, pt.life / pt.maxLife);
        pt.mesh.scale.setScalar(s);
      }

      for (let i = this.shockwaves.length - 1; i >= 0; i--) {
        const sw = this.shockwaves[i]!;
        sw.life -= rawDt;
        if (sw.life <= 0) {
          this.scene.remove(sw.mesh);
          this.shockwaves.splice(i, 1);
          continue;
        }
        const t = 1 - sw.life / sw.maxLife;
        sw.mesh.scale.setScalar(0.8 + t * sw.maxScale);
        (sw.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - t) * 0.65;
      }

      // Smooth Cinematic Camera
      if (this.autoTurntable) {
        this.orbitAzimuth += rawDt * 0.22;
      }
      const targetCamPos = new THREE.Vector3();
      const targetLook = new THREE.Vector3();

      if (this.orbitMode || this.architectMode) {
        const dist = this.architectMode ? 19 : this.orbitDistance;
        targetLook.set(0, 1.8, -0.5);
        targetCamPos.set(
          Math.sin(this.orbitAzimuth) * Math.cos(this.orbitElevation) * dist,
          Math.sin(this.orbitElevation) * dist + 1.5,
          Math.cos(this.orbitAzimuth) * Math.cos(this.orbitElevation) * dist
        );
      } else if (this.shotFlying && this.projectiles.length > 0) {
        const lead = this.projectiles[0]!;
        const p = lead.mesh.position;
        if (p.z > 2.5) {
          // Follow behind projectile soaring toward fortress
          targetCamPos.set(p.x * 0.45 + 3.2, Math.max(4.5, p.y + 3.0), p.z + 9.5);
          targetLook.set(p.x * 0.3, Math.max(1.8, p.y * 0.6), -1.5);
        } else {
          // Wide dramatic collapse view as it slams the castle
          targetCamPos.set(8.5, 9.2, 11.5);
          targetLook.set(0, 2.0, -1.6);
        }
      } else {
        // Cozy foreground catapult + sunlit castle framing
        targetCamPos.set(Math.sin(this.currentAim.yaw) * -3.8 + 2.2, 6.8, 22.8);
        targetLook.set(Math.sin(this.currentAim.yaw) * 4.5, 2.2, -1.2);
      }

      this.camPosCurrent.lerp(targetCamPos, Math.min(1, rawDt * 4.2));
      this.camLookCurrent.lerp(targetLook, Math.min(1, rawDt * 5.0));

      const finalPos = this.camPosCurrent.clone();
      if (this.cameraShake > 0.01) {
        finalPos.x += (Math.random() - 0.5) * this.cameraShake;
        finalPos.y += (Math.random() - 0.5) * this.cameraShake;
        this.cameraShake = Math.max(0, this.cameraShake - rawDt * 2.4);
      }
      this.camera.position.copy(finalPos);
      this.camera.lookAt(this.camLookCurrent);

      // Crisp pulsing bullseye + crosshair reticle facing camera
      if (this.reticleGroup.visible) {
        const pulse = (Math.sin(timeSec * 6) + 1) * 0.5;
        const sc = 0.94 + pulse * 0.14;
        this.reticleGroup.scale.setScalar(sc);
        const haloSc = 1.0 + pulse * 0.34;
        this.reticleHalo.scale.setScalar(haloSc);
        this.reticleHaloMat.opacity = 0.62 * (1 - pulse * 0.65);
        this.reticleGroup.lookAt(this.camera.position);
      }

      this.renderer.render(this.scene, this.camera);
      this.raf = requestAnimationFrame(tick);
    };

    this.raf = requestAnimationFrame(tick);
  }

  public dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.clearDynamicEntities();
    this.renderer.dispose();
  }
}
