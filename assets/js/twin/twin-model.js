// Visor 3D Three.js + GLTFLoader + OrbitControls para el Gemelo Digital Terreneitor (Práctica 5.4).
// Carga el modelo articulado compilado desde OpenSCAD (assets/models/terreneitor.glb),
// enlaza los pivotes reales y anima continuamente mediante requestAnimationFrame con delta acotado.
// Reutilizable tanto en CONTROL (interactivo) como en MONITOREO (sincronizado solo-lectura).

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const DEFAULT_MODEL_URL = "assets/models/terreneitor.glb?v=54-2";

export class TwinModelViewer {
  constructor({
    container,
    motionEngine,
    syncController = null,
    modelUrl = DEFAULT_MODEL_URL,
    onLoadStatus = () => {},
    onMetrics = () => {}
  }) {
    if (!container) throw new Error("Se requiere un contenedor DOM para el visor 3D.");
    this.container = container;
    this.motion = motionEngine;
    this.sync = syncController;
    this.modelUrl = modelUrl;
    this.onLoadStatus = onLoadStatus;
    this.onMetrics = onMetrics;

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.controls = null;
    this.resizeObserver = null;

    this.nodes = {};
    this.ledStripMaterials = [];
    this.ledGreenMaterials = [];
    this.ledRedMaterials = [];
    this.underglowGreen = null;
    this.underglowRed = null;
    this.underglowWhite = null;
    this.musicRing = null;

    this.rafId = null;
    this.lastFrameMs = 0;
    this.fpsFrames = 0;
    this.fpsAccumMs = 0;
    this.currentFps = 0;
    this.disposed = false;
    this.paused = false;
    this.lastTrackedX = 0;
    this.lastTrackedZ = 0;

    this.#initScene();
    this.#loadGlbModel();
    this.#startLoop();
  }

  #initScene() {
    const w = Math.max(240, this.container.clientWidth || 560);
    const h = Math.max(200, this.container.clientHeight || 320);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0d0815);
    this.scene.fog = new THREE.FogExp2(0x0d0815, 0.36);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.02, 12);
    this.camera.position.set(0.36, 0.25, 0.38);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.domElement.className = "twin-canvas";
    this.renderer.domElement.setAttribute("aria-label", "Visor 3D interactivo del gemelo digital Terreneitor");

    this.container.replaceChildren(this.renderer.domElement);

    // OrbitControls (cámara 360°, zoom, suavizado)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.minDistance = 0.22;
    this.controls.maxDistance = 2.4;
    this.controls.maxPolarAngle = Math.PI * 0.485;
    this.controls.target.set(0, 0.055, 0);
    this.controls.update();

    // Iluminación neutra blanca de estudio (sin tinte azul, colores reales del Terreneitor)
    const hemi = new THREE.HemisphereLight(0xffffff, 0x241628, 1.05);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffffff, 1.95);
    sun.position.set(0.85, 1.45, 0.9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 0.1;
    sun.shadow.camera.far = 5;
    sun.shadow.camera.left = -1.2;
    sun.shadow.camera.right = 1.2;
    sun.shadow.camera.top = 1.2;
    sun.shadow.camera.bottom = -1.2;
    sun.shadow.bias = -0.0005;
    this.scene.add(sun);

    const softFill = new THREE.DirectionalLight(0xfff5fa, 0.72);
    softFill.position.set(-0.9, 0.7, -0.8);
    this.scene.add(softFill);

    const backWhite = new THREE.DirectionalLight(0xffffff, 0.55);
    backWhite.position.set(0.7, 0.45, -0.95);
    this.scene.add(backWhite);

    // Suelo con cuadrícula métrica (cada cuadro = 10 cm) y sombras reales
    const floorGeo = new THREE.CircleGeometry(1.45, 48);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x130c1d,
      roughness: 0.78,
      metalness: 0.16
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(2.2, 22, 0xff2d8d, 0x2e1c42);
    grid.position.y = 0.0008;
    grid.material.opacity = 0.48;
    grid.material.transparent = true;
    this.scene.add(grid);

    // Anillo de pulso visual para el comando K · MUSICA
    const ringGeo = new THREE.RingGeometry(0.16, 0.185, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xff2d8d,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide
    });
    this.musicRing = new THREE.Mesh(ringGeo, ringMat);
    this.musicRing.rotation.x = -Math.PI / 2;
    this.musicRing.position.y = 0.002;
    this.scene.add(this.musicRing);

    // Iluminación real fiel al Terreneitor físico: verde/rojo en ruedas y blanco en centro
    this.underglowGreen = new THREE.PointLight(0x18ff4a, 0.42, 0.42);
    this.underglowGreen.position.set(-0.08, 0.032, -0.09);
    this.scene.add(this.underglowGreen);

    this.underglowRed = new THREE.PointLight(0xff1e2d, 0.42, 0.42);
    this.underglowRed.position.set(0.08, 0.032, 0.09);
    this.scene.add(this.underglowRed);

    this.underglowWhite = new THREE.PointLight(0xffffff, 0.28, 0.36);
    this.underglowWhite.position.set(0, 0.042, 0);
    this.scene.add(this.underglowWhite);

    // ResizeObserver para adaptarse a cambios de pestaña, escritorio, móvil y pantalla completa
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
  }

  #loadGlbModel() {
    this.onLoadStatus({ state: "loading", message: "Cargando modelo 3D articulado (OpenSCAD -> GLB)..." });
    const loader = new GLTFLoader();
    loader.load(
      this.modelUrl,
      gltf => {
        if (this.disposed) return;
        const root = gltf.scene;
        this.ledStripMaterials = [];
        this.ledGreenMaterials = [];
        this.ledRedMaterials = [];

        root.traverse(obj => {
          if (obj.name) {
            this.nodes[obj.name] = obj;
          }
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            // Clonar materiales LED para alternar fielmente entre cristal ahumado oscuro (OFF) y verde/rojo/blanco (ON)
            if (obj.material?.name === "led_strip_mat") {
              obj.material = obj.material.clone();
              this.ledStripMaterials.push(obj.material);
            } else if (obj.material?.name === "led_wheel_green_mat") {
              obj.material = obj.material.clone();
              this.ledGreenMaterials.push(obj.material);
            } else if (obj.material?.name === "led_wheel_red_mat") {
              obj.material = obj.material.clone();
              this.ledRedMaterials.push(obj.material);
            }
          }
        });

        this.scene.add(root);
        this.nodes.sceneRoot = root;
        this.onLoadStatus({
          state: "ready",
          message: "Gemelo 3D Terreneitor listo (escala real 0.300 m · OpenSCAD GLB)"
        });
      },
      undefined,
      error => {
        if (this.disposed) return;
        console.error("SCARLETTE TwinModelViewer: error al cargar GLB:", error);
        this.onLoadStatus({
          state: "error",
          message: `No se pudo cargar ${this.modelUrl}: ${error?.message || "error de red"}`
        });
      }
    );
  }

  setCameraPreset(preset = "iso") {
    if (!this.camera || !this.controls) return;
    const tx = this.motion ? this.motion.x : 0;
    const tz = this.motion ? this.motion.z : 0;
    const presets = {
      iso: [tx + 0.36, 0.25, tz + 0.38],
      front: [tx, 0.11, tz - 0.44],
      side: [tx + 0.48, 0.12, tz],
      top: [tx, 0.56, tz + 0.04]
    };
    const [cx, cy, cz] = presets[preset] || presets.iso;
    this.camera.position.set(cx, cy, cz);
    this.controls.target.set(tx, 0.055, tz);
    this.lastTrackedX = tx;
    this.lastTrackedZ = tz;
    this.controls.update();
  }

  resetView() {
    this.setCameraPreset("iso");
  }

  async toggleFullscreen(targetElement = this.container) {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (targetElement?.requestFullscreen) {
        await targetElement.requestFullscreen();
      }
    } catch {
      // Algunos navegadores móviles iOS no soportan requestFullscreen en elementos no-video
    }
  }

  resize() {
    if (this.disposed || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (w < 40 || h < 40) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (!this.paused) {
      this.lastFrameMs = performance.now();
    }
  }

  #startLoop() {
    if (this.rafId !== null) return;
    this.lastFrameMs = performance.now();

    const loop = nowMs => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);

      if (this.paused || document.hidden) {
        this.lastFrameMs = nowMs;
        return;
      }

      const dtSec = Math.min(0.05, Math.max(0, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      const pose = this.motion ? this.motion.step(dtSec) : null;
      if (pose) {
        this.#applyPoseToHierarchy(pose);
      }

      this.controls.update();
      this.renderer.render(this.scene, this.camera);
      this.sync?.recordRenderCompleted?.(nowMs);

      // Medición de FPS cada 500 ms
      this.fpsFrames += 1;
      this.fpsAccumMs += dtSec * 1000;
      if (this.fpsAccumMs >= 500) {
        this.currentFps = Math.round((this.fpsFrames * 1000) / this.fpsAccumMs);
        this.fpsFrames = 0;
        this.fpsAccumMs = 0;
        this.onMetrics({
          fps: this.currentFps,
          pose,
          renderLatencyMs: this.sync?.lastRenderLatencyMs ?? null
        });
      }
    };

    this.rafId = requestAnimationFrame(loop);
  }

  #applyPoseToHierarchy(pose) {
    const root = this.nodes.terreneitor_root;
    const chassis = this.nodes.chassis_hull;
    const frontPivot = this.nodes.front_hinge_pivot;
    const rearPivot = this.nodes.rear_hinge_pivot;

    if (root) {
      root.position.set(pose.x, 0, pose.z);
      root.rotation.y = pose.yaw;
    }

    // Seguimiento suave de cámara para que el Terreneitor nunca salga del encuadre 3D
    if (this.controls && this.camera) {
      const dx = pose.x - this.lastTrackedX;
      const dz = pose.z - this.lastTrackedZ;
      if (Math.abs(dx) > 1e-6 || Math.abs(dz) > 1e-6) {
        this.camera.position.x += dx;
        this.camera.position.z += dz;
        this.controls.target.x += dx;
        this.controls.target.z += dz;
        this.lastTrackedX = pose.x;
        this.lastTrackedZ = pose.z;
      }
    }

    if (chassis) {
      chassis.position.y = pose.hullY;
    }

    // Articulación dual sincronizada (H · ENDEREZAR / JOROBAR) alrededor de pasadores reales:
    // Regla mano derecha en +X: front (-Z) rota -archRad para bajar rueda; rear (+Z) rota +archRad para bajar rueda
    if (frontPivot) {
      frontPivot.rotation.x = -pose.archRad;
    }
    if (rearPivot) {
      rearPivot.rotation.x = pose.archRad;
    }

    // Giro independiente de las 4 ruedas Mecanum (nodos rear están dentro de rear_axle_orient rotado 180° en Y)
    if (this.nodes.wheel_fl_pivot) this.nodes.wheel_fl_pivot.rotation.x = -pose.wheelAngles.fl;
    if (this.nodes.wheel_fr_pivot) this.nodes.wheel_fr_pivot.rotation.x = -pose.wheelAngles.fr;
    if (this.nodes.wheel_rl_pivot) this.nodes.wheel_rl_pivot.rotation.x = pose.wheelAngles.rl;
    if (this.nodes.wheel_rr_pivot) this.nodes.wheel_rr_pivot.rotation.x = pose.wheelAngles.rr;

    // Luces LED fieles al Terreneitor físico:
    // - ON: centro blanco brillante + llantas verde y rojo con reflejo en suelo
    // - OFF: ranura central negra ahumada + rines cristal ahumado gris oscuro (sin verde ni rojo)
    const pulseBoost = pose.musicActive ? 0.65 + 0.85 * pose.musicPulse : 1.0;

    for (const mat of this.ledStripMaterials) {
      if (pose.lightsOn) {
        mat.color.setHex(0xffffff);
        mat.emissive.setHex(0xfff8fc);
        mat.emissiveIntensity = 1.35 * pulseBoost;
        mat.roughness = 0.15;
      } else {
        mat.color.setHex(0x161219);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
        mat.roughness = 0.35;
      }
    }
    for (const mat of this.ledGreenMaterials) {
      if (pose.lightsOn) {
        mat.color.setHex(0x1eff52);
        mat.emissive.setHex(0x18ff4a);
        mat.emissiveIntensity = 1.45 * pulseBoost;
        mat.metalness = 0.12;
        mat.roughness = 0.18;
      } else {
        mat.color.setHex(0x3a3e48);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
        mat.metalness = 0.55;
        mat.roughness = 0.24;
      }
    }
    for (const mat of this.ledRedMaterials) {
      if (pose.lightsOn) {
        mat.color.setHex(0xff2230);
        mat.emissive.setHex(0xff1e2d);
        mat.emissiveIntensity = 1.45 * pulseBoost;
        mat.metalness = 0.12;
        mat.roughness = 0.18;
      } else {
        mat.color.setHex(0x3a3e48);
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
        mat.metalness = 0.55;
        mat.roughness = 0.24;
      }
    }

    const cosY = Math.cos(pose.yaw);
    const sinY = Math.sin(pose.yaw);
    if (this.underglowGreen) {
      this.underglowGreen.position.set(pose.x - 0.09 * cosY - 0.09 * sinY, 0.032, pose.z + 0.09 * sinY - 0.09 * cosY);
      this.underglowGreen.intensity = pose.lightsOn ? 0.45 * pulseBoost : 0.0;
    }
    if (this.underglowRed) {
      this.underglowRed.position.set(pose.x + 0.09 * cosY + 0.09 * sinY, 0.032, pose.z - 0.09 * sinY + 0.09 * cosY);
      this.underglowRed.intensity = pose.lightsOn ? 0.45 * pulseBoost : 0.0;
    }
    if (this.underglowWhite) {
      this.underglowWhite.position.set(pose.x, 0.042, pose.z);
      this.underglowWhite.intensity = pose.lightsOn ? 0.30 * pulseBoost : 0.0;
    }

    if (this.musicRing) {
      this.musicRing.position.set(pose.x, 0.002, pose.z);
      const track = pose.musicTrack || 0;
      if (track === 1) {
        this.musicRing.material.color.setHex(0xff2d8d); // Pista 1: magenta neón
        const s = 0.94 + pose.musicPulse * 0.36;
        this.musicRing.scale.set(s, s, 1);
        this.musicRing.material.opacity = 0.58 * (1 - pose.musicPulse * 0.4);
      } else if (track === 2) {
        this.musicRing.material.color.setHex(0x39e6a3); // Pista 2: menta rítmica
        const s = 0.98 + pose.musicPulse * 0.52;
        this.musicRing.scale.set(s, s, 1);
        this.musicRing.material.opacity = 0.68 * (1 - pose.musicPulse * 0.38);
      } else if (track === 3) {
        this.musicRing.material.color.setHex(0xffd166); // Pista 3: dorado rápido
        const s = 1.02 + pose.musicPulse * 0.68;
        this.musicRing.scale.set(s, s, 1);
        this.musicRing.material.opacity = 0.78 * (1 - pose.musicPulse * 0.35);
      } else {
        this.musicRing.scale.set(0.95, 0.95, 1);
        this.musicRing.material.opacity = 0;
      }
    }
  }

  dispose() {
    this.disposed = true;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.controls?.dispose();
    this.renderer?.dispose();
  }
}
