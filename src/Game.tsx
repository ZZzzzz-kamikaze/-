import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { ColladaLoader } from "three/examples/jsm/loaders/ColladaLoader.js";

// ── Chunk constants ──────────────────────────────────────────────
const CHUNK_SIZE = 16;
const RENDER_DISTANCE = 6;

const HOTBAR_SIZE = 9;
const HOTBAR_ITEMS: (string | null)[] = Array(HOTBAR_SIZE).fill(null);

type CameraMode = "first" | "thirdRear" | "thirdFront";

// ── Web Audio: improved swing sound ──────────────────────────────
let audioCtx: AudioContext | null = null;

function playSwingSound() {
  if (!audioCtx) audioCtx = new AudioContext();
  const ctx = audioCtx;
  const now = ctx.currentTime;
  const duration = 0.13;

  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * duration);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = (Math.random() * 2 - 1) * 0.45;
  }

  const noise = ctx.createBufferSource();
  noise.buffer = buffer;

  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 1500;

  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 3500;

  const noiseGain = ctx.createGain();
  noiseGain.gain.setValueAtTime(0.001, now);
  noiseGain.gain.linearRampToValueAtTime(0.18, now + 0.01);
  noiseGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  const osc = ctx.createOscillator();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(170, now);
  osc.frequency.exponentialRampToValueAtTime(85, now + duration);

  const oscGain = ctx.createGain();
  oscGain.gain.setValueAtTime(0.001, now);
  oscGain.gain.linearRampToValueAtTime(0.06, now + 0.01);
  oscGain.gain.exponentialRampToValueAtTime(0.001, now + duration);

  noise.connect(hp);
  hp.connect(lp);
  lp.connect(noiseGain);
  noiseGain.connect(ctx.destination);

  osc.connect(oscGain);
  oscGain.connect(ctx.destination);

  noise.start(now);
  noise.stop(now + duration);
  osc.start(now);
  osc.stop(now + duration);
}

// ── Hotbar UI ────────────────────────────────────────────────────
function Hotbar({
  selected,
  onSelect,
}: {
  selected: number;
  onSelect: (i: number) => void;
}) {
  return (
    <div
      style={{
        position: "absolute",
        bottom: "56px",
        left: "50%",
        transform: "translateX(-50%)",
        display: "flex",
        gap: "4px",
        pointerEvents: "auto",
        userSelect: "none",
      }}
    >
      {HOTBAR_ITEMS.map((item, i) => (
        <div
          key={i}
          onClick={() => onSelect(i)}
          style={{
            width: "52px",
            height: "52px",
            background:
              selected === i
                ? "rgba(255,255,255,0.3)"
                : "rgba(0,0,0,0.55)",
            border:
              selected === i
                ? "2px solid rgba(255,255,255,0.9)"
                : "2px solid rgba(255,255,255,0.25)",
            borderRadius: "6px",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            boxShadow:
              selected === i ? "0 0 8px rgba(255,255,255,0.4)" : "none",
            transition: "all 0.1s",
            position: "relative",
          }}
        >
          {item && <div style={{ fontSize: "22px" }}>{item}</div>}
          <div
            style={{
              position: "absolute",
              top: "2px",
              left: "5px",
              fontSize: "10px",
              color: "rgba(255,255,255,0.6)",
              fontFamily: "monospace",
              fontWeight: "bold",
            }}
          >
            {i + 1}
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Chunk manager ────────────────────────────────────────────────
function createChunkMesh(cx: number, cz: number): THREE.Object3D {
  const group = new THREE.Group();
  const grid = new THREE.GridHelper(
    CHUNK_SIZE,
    CHUNK_SIZE,
    0x444444,
    0x2a2a2a,
  );
  grid.position.set(
    cx * CHUNK_SIZE + CHUNK_SIZE / 2,
    0,
    cz * CHUNK_SIZE + CHUNK_SIZE / 2,
  );
  group.add(grid);
  return group;
}

class ChunkManager {
  scene: THREE.Scene;
  loaded = new Map<string, THREE.Object3D>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  key(cx: number, cz: number) {
    return `${cx},${cz}`;
  }

  update(px: number, pz: number) {
    const pcx = Math.floor(px / CHUNK_SIZE);
    const pcz = Math.floor(pz / CHUNK_SIZE);
    const r = RENDER_DISTANCE;

    for (let dx = -r; dx <= r; dx++) {
      for (let dz = -r; dz <= r; dz++) {
        if (dx * dx + dz * dz > r * r) continue;
        const k = this.key(pcx + dx, pcz + dz);
        if (!this.loaded.has(k)) {
          const m = createChunkMesh(pcx + dx, pcz + dz);
          this.scene.add(m);
          this.loaded.set(k, m);
        }
      }
    }

    const unloadR = r + 1;
    for (const [k, mesh] of this.loaded) {
      const [cxS, czS] = k.split(",");
      const dx = parseInt(cxS, 10) - pcx;
      const dz = parseInt(czS, 10) - pcz;

      if (dx * dx + dz * dz > unloadR * unloadR) {
        this.scene.remove(mesh);
        mesh.traverse((o) => {
          if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) {
            o.geometry.dispose();
            const m = o.material;
            if (Array.isArray(m)) m.forEach((x) => x.dispose());
            else m.dispose();
          }
        });
        this.loaded.delete(k);
      }
    }
  }

  dispose() {
    for (const m of this.loaded.values()) this.scene.remove(m);
    this.loaded.clear();
  }
}

// ── Helpers ──────────────────────────────────────────────────────
function cycleCameraMode(current: CameraMode): CameraMode {
  if (current === "first") return "thirdRear";
  if (current === "thirdRear") return "thirdFront";
  return "first";
}

function getCameraModeLabel(mode: CameraMode) {
  if (mode === "thirdRear") return "👁 三人称(後)";
  if (mode === "thirdFront") return " 三人称(前)";
  return "";
}

function getThirdPersonOffset(
  yaw: number,
  pitch: number,
  distance: number,
  height: number,
  frontView: boolean,
) {
  const offset = new THREE.Vector3(0, height, frontView ? -distance : distance);

  const pitchQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0),
    pitch * 0.6,
  );

  const yawQuat = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0),
    yaw,
  );

  offset.applyQuaternion(pitchQuat);
  offset.applyQuaternion(yawQuat);

  return offset;
}

function applyNearestTextureFilter(object: THREE.Object3D) {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;

    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];

    for (const material of materials) {
      const standardMat = material as THREE.MeshStandardMaterial &
        THREE.MeshPhongMaterial &
        THREE.MeshLambertMaterial;

      if (standardMat.map) {
        standardMat.map.magFilter = THREE.NearestFilter;
        standardMat.map.minFilter = THREE.NearestFilter;
        standardMat.map.needsUpdate = true;
      }
    }
  });
}

function disposeObject3D(object: THREE.Object3D) {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;

    mesh.geometry?.dispose();

    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];

    mats.forEach((m) => {
      const material = m as THREE.Material & {
        map?: THREE.Texture | null;
      };
      if (material.map) material.map.dispose();
      material.dispose();
    });
  });
}

function prepareStevePart(
  part: THREE.Object3D,
  pivotMode: "center" | "top",
  scale = 0.01,
) {
  applyNearestTextureFilter(part);
  part.scale.setScalar(scale);

  // すべてのパーツを上下反転して立たせる
  part.rotation.set(Math.PI / 2, Math.PI, 0);
  part.position.set(0, 0, 0);

  const box = new THREE.Box3().setFromObject(part);
  const center = box.getCenter(new THREE.Vector3());

  part.position.x -= center.x;
  part.position.z -= center.z;

  if (pivotMode === "center") {
    part.position.y -= center.y;
  } else {
    part.position.y -= box.max.y;
  }
}

// ── Main component ───────────────────────────────────────────────
export default function Game() {
  const mountRef = useRef<HTMLDivElement>(null);

  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState(false);
  const [hotbarSelected, setHotbarSelected] = useState(0);
  const [isDashing, setIsDashing] = useState(false);
  const [isSneaking, setIsSneaking] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>("first");
  const [chunkInfo, setChunkInfo] = useState({ cx: 0, cz: 0, loaded: 0 });

  const hotbarSelectedRef = useRef(0);
  const cameraModeRef = useRef<CameraMode>("first");

  const handleHotbarSelect = useCallback((i: number) => {
    setHotbarSelected(i);
    hotbarSelectedRef.current = i;
  }, []);

  const updateCameraMode = useCallback((mode: CameraMode) => {
    cameraModeRef.current = mode;
    setCameraMode(mode);
  }, []);

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    // ── Main scene
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x87ceeb);
    scene.fog = new THREE.Fog(
      0x87ceeb,
      RENDER_DISTANCE * CHUNK_SIZE * 0.8,
      RENDER_DISTANCE * CHUNK_SIZE,
    );

    // ── HUD scene
    const hudScene = new THREE.Scene();
    hudScene.add(new THREE.AmbientLight(0xffffff, 1.0));
    const hudSun = new THREE.DirectionalLight(0xffffff, 0.8);
    hudSun.position.set(-2, 3, 2);
    hudScene.add(hudSun);

    // ── Cameras
    const aspect = mount.clientWidth / mount.clientHeight;
    const camera = new THREE.PerspectiveCamera(
      75,
      aspect,
      0.1,
      RENDER_DISTANCE * CHUNK_SIZE + 16,
    );
    camera.position.set(0, 1.7, 0);

    const hudCamera = new THREE.PerspectiveCamera(45, aspect, 0.01, 20);
    hudCamera.position.set(0, 0, 0);
    hudCamera.lookAt(0, 0, -1);

    // ── Renderer
    let renderer: THREE.WebGLRenderer;
    try {
      const canvas = document.createElement("canvas");
      if (!canvas.getContext("webgl2") && !canvas.getContext("webgl")) {
        setError("WebGLが利用できません。");
        return;
      }
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: "default",
        canvas,
      });
    } catch {
      setError("WebGLが利用できません。");
      return;
    }

    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.autoClear = false;
    renderer.shadowMap.enabled = true;
    mount.appendChild(renderer.domElement);

    // ── Lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const sun = new THREE.DirectionalLight(0xfff5cc, 1.0);
    sun.position.set(20, 40, 10);
    sun.castShadow = true;
    scene.add(sun);

    // ── Chunks
    const chunks = new ChunkManager(scene);
    chunks.update(0, 0);

    // ── Player body rig
    const playerBody = new THREE.Group();
    playerBody.visible = false;
    scene.add(playerBody);

    const skinMat = new THREE.MeshLambertMaterial({ color: 0xc68642 });
    const shirtMat = new THREE.MeshLambertMaterial({ color: 0x3a5fa0 });
    const pantsMat = new THREE.MeshLambertMaterial({ color: 0x2e4d87 });

    // body pivot
    const bodyPivot = new THREE.Group();
    bodyPivot.position.y = 0.95;
    playerBody.add(bodyPivot);

    // head pivot
    const headGroup = new THREE.Group();
    headGroup.position.y = 1.55;
    playerBody.add(headGroup);

    // arms
    const leftArmPivot = new THREE.Group();
    leftArmPivot.position.set(-0.3, 1.2, 0);
    playerBody.add(leftArmPivot);

    const rightArmPivot = new THREE.Group();
    rightArmPivot.position.set(0.3, 1.2, 0);
    playerBody.add(rightArmPivot);

    // legs
    const leftLegPivot = new THREE.Group();
    leftLegPivot.position.set(-0.04, 0.75, 0);
    playerBody.add(leftLegPivot);

    const rightLegPivot = new THREE.Group();
    rightLegPivot.position.set(0.04, 0.75, 0);
    playerBody.add(rightLegPivot);

    // fallback block meshes
    const fallbackBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.75, 0.28),
      shirtMat,
    );
    bodyPivot.add(fallbackBody);

    const fallbackHead = new THREE.Mesh(
      new THREE.BoxGeometry(0.5, 0.5, 0.5),
      skinMat,
    );
    headGroup.add(fallbackHead);

    const fallbackLeftArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.7, 0.2),
      skinMat,
    );
    fallbackLeftArm.position.y = -0.35;
    leftArmPivot.add(fallbackLeftArm);

    const fallbackRightArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.7, 0.2),
      skinMat,
    );
    fallbackRightArm.position.y = -0.35;
    rightArmPivot.add(fallbackRightArm);

    const fallbackLeftLeg = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.75, 0.22),
      pantsMat,
    );
    fallbackLeftLeg.position.y = -0.375;
    leftLegPivot.add(fallbackLeftLeg);

    const fallbackRightLeg = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.75, 0.22),
      pantsMat,
    );
    fallbackRightLeg.position.y = -0.375;
    rightLegPivot.add(fallbackRightLeg);

    playerBody.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });

    // DAE visual parts
    let daeLoaded = false;
    const BASE_URL = import.meta.env.BASE_URL ?? "/";
    const colladaLoader = new ColladaLoader();

    colladaLoader.load(
      BASE_URL + "steve/model.dae",
      (collada) => {
        const src = collada.scene;

        const bodySrc = src.getObjectByName("group_0");
        const headSrc = src.getObjectByName("instance_0");
        const rightArmSrc = src.getObjectByName("instance_1");
        const leftArmSrc = src.getObjectByName("instance_2");
        const rightLegSrc = src.getObjectByName("instance_3");
        const leftLegSrc = src.getObjectByName("instance_4");

        if (
          bodySrc &&
          headSrc &&
          rightArmSrc &&
          leftArmSrc &&
          rightLegSrc &&
          leftLegSrc
        ) {
          const bodyPart = bodySrc.clone(true);
          const headPart = headSrc.clone(true);
          const rightArmPart = rightArmSrc.clone(true);
          const leftArmPart = leftArmSrc.clone(true);
          const rightLegPart = rightLegSrc.clone(true);
          const leftLegPart = leftLegSrc.clone(true);

          // 頭と胴体を 1/2 に
          prepareStevePart(bodyPart, "center", 0.005);
          prepareStevePart(headPart, "center", 0.005);
          prepareStevePart(rightArmPart, "top", 0.01);
          prepareStevePart(leftArmPart, "top", 0.01);
          prepareStevePart(rightLegPart, "top", 0.01);
          prepareStevePart(leftLegPart, "top", 0.01);

          // 強引な位置微調整
          bodyPart.position.x -= 0.5;
          bodyPart.position.y -= 0.10;

          headPart.position.x += 0.08;
          headPart.position.y -= 0.14;

          leftArmPart.position.x -= 0.03;
          rightArmPart.position.x += 0.03;
          leftLegPart.position.x -= 0.015;
          rightLegPart.position.x += 0.015;

          bodyPivot.add(bodyPart);
          headGroup.add(headPart);
          rightArmPivot.add(rightArmPart);
          leftArmPivot.add(leftArmPart);
          rightLegPivot.add(rightLegPart);
          leftLegPivot.add(leftLegPart);

          // fallback hide
          fallbackBody.visible = false;
          fallbackHead.visible = false;
          fallbackLeftArm.visible = false;
          fallbackRightArm.visible = false;
          fallbackLeftLeg.visible = false;
          fallbackRightLeg.visible = false;

          daeLoaded = true;
        }
      },
      undefined,
      (err) => {
        console.warn("Steve DAE load error:", err);
      },
    );

    // ── HUD first-person arm
    const ARM_REST_POS = new THREE.Vector3(0.62, -0.58, -1.0);
    const ARM_REST_ROT = new THREE.Euler(0.16, -0.34, 0.08);

    const armPivot = new THREE.Group();
    armPivot.position.copy(ARM_REST_POS);
    armPivot.rotation.copy(ARM_REST_ROT);
    hudScene.add(armPivot);

    const hudArm = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.9, 0.24),
      skinMat,
    );
    hudArm.position.set(0, -0.38, 0);
    armPivot.add(hudArm);

    // ── Swing animation
    let swinging = false;
    let swingT = 0;

    const startSwing = () => {
      if (swinging) return;
      swinging = true;
      swingT = 0;
      playSwingSound();
    };

    // ── Input state
    let isLocked = false;
    let yaw = 0;
    let pitch = 0;
    const keys: Record<string, boolean> = {};
    let dashing = false;
    let lastWPressTime = 0;
    const DOUBLE_TAP_MS = 280;

    const handleKeyDown = (e: KeyboardEvent) => {
      keys[e.code] = true;

      if (e.code.startsWith("Digit")) {
        const n = parseInt(e.key, 10);
        if (n >= 1 && n <= 9) {
          setHotbarSelected(n - 1);
          hotbarSelectedRef.current = n - 1;
        }
      }

      if (e.code === "KeyW" && !e.repeat) {
        const now = performance.now();
        if (now - lastWPressTime < DOUBLE_TAP_MS) {
          dashing = true;
          setIsDashing(true);
        }
        lastWPressTime = now;
      }

      if (e.code === "Space" && onGround) {
        velY = JUMP_FORCE;
        onGround = false;
        e.preventDefault();
      }

      if (e.code === "KeyF" && !e.repeat) {
        const nextMode = cycleCameraMode(cameraModeRef.current);
        updateCameraMode(nextMode);
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      keys[e.code] = false;
      if (e.code === "KeyW") {
        dashing = false;
        setIsDashing(false);
      }
    };

    const handleWheel = (e: WheelEvent) => {
      const dir = e.deltaY > 0 ? 1 : -1;
      const next = (hotbarSelectedRef.current + dir + HOTBAR_SIZE) % HOTBAR_SIZE;
      setHotbarSelected(next);
      hotbarSelectedRef.current = next;
    };

    const handleMouseMove = (e: MouseEvent) => {
      if (!isLocked) return;
      yaw -= e.movementX * 0.002;
      pitch -= e.movementY * 0.002;
      pitch = Math.max(-Math.PI / 2 + 0.01, Math.min(Math.PI / 2 - 0.01, pitch));
    };

    const handlePointerLockChange = () => {
      isLocked = document.pointerLockElement === renderer.domElement;
      setLocked(isLocked);
    };

    const handleClick = () => {
      if (!isLocked) renderer.domElement.requestPointerLock();
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button === 0 && isLocked) startSwing();
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("keyup", handleKeyUp);
    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("pointerlockchange", handlePointerLockChange);
    document.addEventListener("wheel", handleWheel, { passive: true });
    document.addEventListener("mousedown", handleMouseDown);
    renderer.domElement.addEventListener("click", handleClick);

    // ── Player physics
    const playerPos = new THREE.Vector3(0, 0, 0);
    const SPEED = 6;
    const DASH_MULT = 2;
    const SNEAK_MULT = 0.4;
    const GRAVITY = -20;
    const JUMP_FORCE = 8;
    const GROUND_Y = 0;
    const NORMAL_EYE = 1.7;
    const SNEAK_EYE = 1.2;
    let eyeOffset = NORMAL_EYE;
    let velY = 0;
    let onGround = true;

    const clock = new THREE.Timer();
    const qYaw = new THREE.Quaternion();
    const qPitch = new THREE.Quaternion();
    const UP = new THREE.Vector3(0, 1, 0);
    const RIGHT_AXIS = new THREE.Vector3(1, 0, 0);

    let frameCount = 0;
    let animId: number;

    const animateThirdPersonSteve = (
      moving: boolean,
      grounded: boolean,
      currentPitch: number,
      dash: boolean,
      punching: boolean,
      punchProgress: number,
    ) => {
      const speedMul = dash ? 1.7 : 1.0;

      // 地上では普通に歩行
      const groundWalkStrength = moving && grounded ? 1 : 0;
      const groundWalk =
        Math.sin(Date.now() * 0.012 * speedMul) * 0.75 * groundWalkStrength;

      // 空中ではジャンプ中っぽく少し手足を動かす
      const airMove = !grounded ? Math.sin(Date.now() * 0.02) * 0.28 : 0;

      const walk = groundWalk + airMove;
      const idle = Math.sin(Date.now() * 0.003) * 0.02;

      let punch = 0;
      if (punching) {
        if (punchProgress < 0.42) {
          const t = punchProgress / 0.42;
          punch = Math.sin(t * Math.PI / 2) * 1.35;
        } else {
          const t = (punchProgress - 0.42) / 0.58;
          punch = (1 - t) * 1.35;
        }
      }

      leftArmPivot.rotation.x = walk + idle;
      leftArmPivot.rotation.z = 0;

      rightArmPivot.rotation.x = -walk - idle + punch;
      rightArmPivot.rotation.z = punch * 0.15;

      leftLegPivot.rotation.x = -walk;
      rightLegPivot.rotation.x = walk;

      headGroup.rotation.x = currentPitch * 0.35;
      headGroup.rotation.z = 0;

      // DAE時だけ少し補正
      if (daeLoaded) {
        bodyPivot.position.x = 0;
      } else {
        bodyPivot.position.x = 0;
      }
    };

    const animate = () => {
      animId = requestAnimationFrame(animate);
      clock.update();
      const delta = Math.min(clock.getDelta(), 0.1);

      const sneaking = keys["ShiftLeft"] || keys["ShiftRight"];
      setIsSneaking(sneaking);

      const speed = sneaking
        ? SPEED * SNEAK_MULT
        : dashing
          ? SPEED * DASH_MULT
          : SPEED;

      const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
      const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const dir = new THREE.Vector3();

      if (keys["KeyW"] || keys["ArrowUp"]) dir.add(fwd);
      if (keys["KeyS"] || keys["ArrowDown"]) dir.sub(fwd);
      if (keys["KeyA"] || keys["ArrowLeft"]) dir.sub(right);
      if (keys["KeyD"] || keys["ArrowRight"]) dir.add(right);

      const isMoving = dir.lengthSq() > 0;

      if (isMoving) {
        dir.normalize();
        playerPos.addScaledVector(dir, speed * delta);
      }

      velY += GRAVITY * delta;
      playerPos.y += velY * delta;

      if (playerPos.y <= GROUND_Y) {
        playerPos.y = GROUND_Y;
        velY = 0;
        onGround = true;
      }

      const targetEye = sneaking ? SNEAK_EYE : NORMAL_EYE;
      eyeOffset += (targetEye - eyeOffset) * Math.min(12 * delta, 1);

      const currentMode = cameraModeRef.current;
      const isThirdPerson = currentMode !== "first";

      if (isThirdPerson) {
        const frontView = currentMode === "thirdFront";

        const lookTarget = new THREE.Vector3(
          playerPos.x,
          playerPos.y + eyeOffset + 0.45,
          playerPos.z,
        );

        const offset = getThirdPersonOffset(
          yaw,
          pitch,
          frontView ? 4.2 : 4.8,
          1.9,
          frontView,
        );

        camera.position.copy(lookTarget).add(offset);
        camera.lookAt(lookTarget);

        playerBody.visible = true;
        armPivot.visible = false;

        const bodyBob =
          isMoving && onGround ? Math.abs(Math.sin(Date.now() * 0.012)) * 0.04 : 0;

        playerBody.position.set(playerPos.x, playerPos.y + bodyBob, playerPos.z);
        playerBody.rotation.y = yaw;

        animateThirdPersonSteve(
          isMoving,
          onGround,
          pitch,
          dashing,
          swinging,
          swingT,
        );
      } else {
        playerBody.visible = false;
        armPivot.visible = true;

        qYaw.setFromAxisAngle(UP, yaw);
        qPitch.setFromAxisAngle(RIGHT_AXIS, pitch);
        camera.quaternion.copy(qYaw).multiply(qPitch);
        camera.position.set(playerPos.x, playerPos.y + eyeOffset, playerPos.z);
      }

      if (++frameCount % 10 === 0) {
        chunks.update(playerPos.x, playerPos.z);
        setChunkInfo({
          cx: Math.floor(playerPos.x / CHUNK_SIZE),
          cz: Math.floor(playerPos.z / CHUNK_SIZE),
          loaded: chunks.loaded.size,
        });
      }

      // first-person arm swing
      if (swinging) {
        swingT = Math.min(swingT + delta * 7, 1);

        let angle: number;
        if (swingT < 0.42) {
          const t = swingT / 0.42;
          angle = Math.sin(t * Math.PI / 2) * (Math.PI * 0.62);
        } else {
          const t = (swingT - 0.42) / 0.58;
          angle = (1 - t) * (Math.PI * 0.62);
        }

        const forward =
          Math.sin(
            swingT < 0.42 ? swingT / 0.42 : 1 - (swingT - 0.42) / 0.58,
          ) * 0.18;

        armPivot.rotation.x = ARM_REST_ROT.x - angle;
        armPivot.rotation.y = ARM_REST_ROT.y + 0.08;
        armPivot.rotation.z = ARM_REST_ROT.z - 0.08;

        armPivot.position.set(
          ARM_REST_POS.x + 0.02,
          ARM_REST_POS.y - 0.02,
          ARM_REST_POS.z - forward,
        );

        if (swingT >= 1) {
          swinging = false;
          armPivot.position.copy(ARM_REST_POS);
          armPivot.rotation.copy(ARM_REST_ROT);
        }
      } else {
        if (isMoving && onGround) {
          const bob = Math.sin(Date.now() * 0.008) * 0.015;
          armPivot.position.set(
            ARM_REST_POS.x,
            ARM_REST_POS.y + bob,
            ARM_REST_POS.z,
          );
          armPivot.rotation.set(
            ARM_REST_ROT.x,
            ARM_REST_ROT.y,
            ARM_REST_ROT.z + bob * 0.3,
          );
        } else {
          armPivot.position.lerp(ARM_REST_POS, 0.15);
          armPivot.rotation.x += (ARM_REST_ROT.x - armPivot.rotation.x) * 0.15;
          armPivot.rotation.y += (ARM_REST_ROT.y - armPivot.rotation.y) * 0.15;
          armPivot.rotation.z += (ARM_REST_ROT.z - armPivot.rotation.z) * 0.15;
        }
      }

      renderer.clear();
      renderer.render(scene, camera);

      if (!isThirdPerson) {
        renderer.clearDepth();
        renderer.render(hudScene, hudCamera);
      }
    };

    animate();

    const handleResize = () => {
      if (!mount) return;
      const w = mount.clientWidth;
      const h = mount.clientHeight;

      camera.aspect = w / h;
      camera.updateProjectionMatrix();

      hudCamera.aspect = w / h;
      hudCamera.updateProjectionMatrix();

      renderer.setSize(w, h);
    };

    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(animId);

      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("keyup", handleKeyUp);
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener(
        "pointerlockchange",
        handlePointerLockChange,
      );
      document.removeEventListener("wheel", handleWheel);
      document.removeEventListener("mousedown", handleMouseDown);
      renderer.domElement.removeEventListener("click", handleClick);
      window.removeEventListener("resize", handleResize);

      chunks.dispose();
      disposeObject3D(playerBody);
      disposeObject3D(armPivot);

      if (document.pointerLockElement === renderer.domElement) {
        document.exitPointerLock();
      }

      if (mount.contains(renderer.domElement)) {
        mount.removeChild(renderer.domElement);
      }

      renderer.dispose();
    };
  }, [updateCameraMode]);

  const isThirdPerson = cameraMode !== "first";

  return (
    <div
      style={{
        position: "relative",
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
      }}
    >
      {error ? (
        <div
          style={{
            width: "100vw",
            height: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            background: "#1a1a2e",
            color: "#fff",
            flexDirection: "column",
            gap: "16px",
          }}
        >
          <div style={{ fontSize: "48px" }}>⚠️</div>
          <div style={{ fontSize: "20px", fontWeight: "bold" }}>エラー</div>
          <div style={{ color: "#aaa" }}>{error}</div>
        </div>
      ) : (
        <>
          <div ref={mountRef} style={{ width: "100%", height: "100%" }} />

          {/* Crosshair */}
          <div
            style={{
              position: "absolute",
              top: "50%",
              left: "50%",
              transform: "translate(-50%, -50%)",
              pointerEvents: "none",
              color: "white",
              fontSize: "28px",
              lineHeight: 1,
              textShadow: "0 0 4px black",
              userSelect: "none",
              fontWeight: "bold",
              opacity: isThirdPerson ? 0.7 : 1,
            }}
          >
            +
          </div>

          {/* Dash indicator */}
          {isDashing && (
            <div
              style={{
                position: "absolute",
                top: "16px",
                right: "20px",
                background: "rgba(255,200,0,0.85)",
                color: "#000",
                padding: "4px 12px",
                borderRadius: "20px",
                fontSize: "13px",
                fontFamily: "monospace",
                fontWeight: "bold",
                pointerEvents: "none",
                userSelect: "none",
                boxShadow: "0 0 10px rgba(255,200,0,0.6)",
              }}
            >
              ⚡ DASH
            </div>
          )}

          {/* Sneak indicator */}
          {isSneaking && (
            <div
              style={{
                position: "absolute",
                top: isDashing ? "52px" : "16px",
                right: "20px",
                background: "rgba(80,80,200,0.85)",
                color: "#fff",
                padding: "4px 12px",
                borderRadius: "20px",
                fontSize: "13px",
                fontFamily: "monospace",
                fontWeight: "bold",
                pointerEvents: "none",
                userSelect: "none",
                boxShadow: "0 0 10px rgba(80,80,200,0.5)",
              }}
            >
              🔽 スニーク
            </div>
          )}

          {/* Camera mode indicator */}
          {cameraMode !== "first" && (
            <div
              style={{
                position: "absolute",
                top:
                  isDashing && isSneaking
                    ? "88px"
                    : isDashing || isSneaking
                      ? "52px"
                      : "16px",
                right: "20px",
                background:
                  cameraMode === "thirdFront"
                    ? "rgba(140,60,220,0.88)"
                    : "rgba(0,160,80,0.88)",
                color: "#fff",
                padding: "4px 12px",
                borderRadius: "20px",
                fontSize: "13px",
                fontFamily: "monospace",
                fontWeight: "bold",
                pointerEvents: "none",
                userSelect: "none",
                boxShadow:
                  cameraMode === "thirdFront"
                    ? "0 0 10px rgba(160,80,255,0.5)"
                    : "0 0 10px rgba(0,200,80,0.5)",
              }}
            >
              {getCameraModeLabel(cameraMode)}
            </div>
          )}

          {/* Chunk info */}
          <div
            style={{
              position: "absolute",
              top: "12px",
              left: "14px",
              background: "rgba(0,0,0,0.45)",
              color: "#ccc",
              padding: "5px 10px",
              borderRadius: "6px",
              fontSize: "11px",
              fontFamily: "monospace",
              pointerEvents: "none",
              userSelect: "none",
              lineHeight: 1.6,
            }}
          >
            <div>チャンク: ({chunkInfo.cx}, {chunkInfo.cz})</div>
            <div>ロード済み: {chunkInfo.loaded} チャンク</div>
          </div>

          {/* Start overlay */}
          {!locked && (
            <div
              style={{
                position: "absolute",
                top: "50%",
                left: "50%",
                transform: "translate(-50%, -70%)",
                background: "rgba(0,0,0,0.65)",
                color: "white",
                padding: "20px 32px",
                borderRadius: "12px",
                fontSize: "16px",
                textAlign: "center",
                pointerEvents: "none",
                backdropFilter: "blur(4px)",
                border: "1px solid rgba(255,255,255,0.15)",
              }}
            >
              <div style={{ fontSize: "24px", marginBottom: "8px" }}>🎮</div>
              <div style={{ fontWeight: "bold", marginBottom: "4px" }}>
                クリックしてゲーム開始
              </div>
              <div style={{ fontSize: "13px", color: "#ccc" }}>
                マウスがロックされます
              </div>
            </div>
          )}

          <Hotbar selected={hotbarSelected} onSelect={handleHotbarSelect} />

          {/* Controls HUD */}
          <div
            style={{
              position: "absolute",
              bottom: "14px",
              left: "50%",
              transform: "translateX(-50%)",
              background: "rgba(0,0,0,0.5)",
              color: "white",
              padding: "5px 16px",
              borderRadius: "20px",
              fontSize: "12px",
              fontFamily: "monospace",
              pointerEvents: "none",
              userSelect: "none",
              display: "flex",
              gap: "12px",
              whiteSpace: "nowrap",
            }}
          >
            <span>WASD: 移動</span>
            <span>|</span>
            <span>WW: ダッシュ</span>
            <span>|</span>
            <span>Shift: スニーク</span>
            <span>|</span>
            <span>Space: ジャンプ</span>
            <span>|</span>
            <span>F: 視点切替</span>
            <span>|</span>
            <span>左クリック: 殴る</span>
            <span>|</span>
            <span>ESC: 解除</span>
          </div>
        </>
      )}
    </div>
  );
}
