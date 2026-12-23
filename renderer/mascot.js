import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import officialModel from './assets/mascot.glb?url';
import './mascot.css';

const defaults = {
  glow: 1, reflection: .85, scale: 1, speed: 1, particles: false,
  spontaneous: true, fps: 30, quality: 'balanced', personality: 'amigavel',
};

const qualityRatio = { low: .8, balanced: 1.35, high: 2 };
const emotionLight = { idle: '#82ccff', listening: '#9beae1', thinking: '#b7b4ff', speaking: '#94dfff', resting: '#75a7e0', sleep: '#7582bb' };
const loadedClips = { hover: 'Hover', wave: 'Wave', rest: 'Rest', flight: 'Flight' };
const motionDurations = { hover: 2700, wave: 1600, rest: 2150, flight: 1700, walk: 3200, run: 2600, sit: 3000, sleep: 5400 };
const pivotNames = [
  'HeadPivot', 'LeftEyePivot', 'RightEyePivot', 'LeftShoulderPivot', 'RightShoulderPivot',
  'LeftElbowPivot', 'RightElbowPivot', 'LeftGripperPivot', 'RightGripperPivot', 'ThrusterPivot',
];
const maxImportBytes = 32 * 1024 * 1024;
const colorPattern = /^#[\da-f]{6}$/i;
const clamp = THREE.MathUtils.clamp;

function appearanceValue(value, fallback, min, max) {
  return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : fallback;
}

function inside(node, name) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.name.endsWith(name)) return true;
  }
  return false;
}

function originalMaterials(root) {
  const materials = new Map();
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const tag = inside(mesh, 'EyePivot') ? 'eyes' : inside(mesh, 'EmblemPivot') ? 'emblem' : '';
    const original = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const replacements = original.map(material => {
      const key = `${material.uuid}:${tag}`;
      if (!materials.has(key)) {
        const isolated = material.clone();
        const name = material.name;
        const part = tag === 'emblem' ? 'emblem'
          : tag === 'eyes' && /LED|cyan/i.test(name) ? 'eyes'
            : /Porcelain alloy|Pearl titanium/i.test(name) ? 'armor'
              : /Cobalt enamel/i.test(name) ? 'accent'
                : /LED|cyan/i.test(name) ? 'light' : '';
        materials.set(key, {
          part, material: isolated, baseColor: isolated.color?.clone(),
          baseEmission: isolated.emissive?.clone(), baseIntensity: isolated.emissiveIntensity,
        });
      }
      return materials.get(key).material;
    });
    mesh.material = Array.isArray(mesh.material) ? replacements : replacements[0];
  });
  return [...materials.values()];
}

function disposeScene(root) {
  const textures = new Set();
  const materials = new Set();
  const geometry = new Set();
  root?.traverse(node => {
    if (node.geometry) geometry.add(node.geometry);
    if (node.material) {
      for (const material of [node.material].flat()) {
        materials.add(material);
        for (const property of Object.values(material)) if (property?.isTexture) textures.add(property);
      }
    }
  });
  for (const item of [...geometry, ...materials, ...textures]) item.dispose();
}

async function readLocalModel(blob, loader) {
  if (!(blob instanceof Blob) || blob.size < 24 || blob.size > maxImportBytes) {
    throw new Error('Selecione um arquivo GLB local de até 32 MiB.');
  }
  const bytes = await blob.arrayBuffer();
  const view = new DataView(bytes);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
      view.getUint32(8, true) !== bytes.byteLength || view.getUint32(16, true) !== 0x4e4f534a ||
      view.getUint32(12, true) > bytes.byteLength - 20) {
    throw new Error('Arquivo GLB 2.0 inválido.');
  }
  const metadata = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, view.getUint32(12, true))));
  if ([...metadata.buffers ?? [], ...metadata.images ?? []].some(resource => 'uri' in resource)) {
    throw new Error('Exporte o GLB com geometria e texturas integradas ao arquivo.');
  }
  return loader.parseAsync(bytes, '');
}

function makeParticles() {
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(24 * 3);
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { color: { value: new THREE.Color('#61ddff') } },
    vertexShader: `void main(){
      vec4 projected = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = clamp(8.0 / -projected.z, 2.0, 5.0);
      gl_Position = projectionMatrix * projected;
    }`,
    fragmentShader: `uniform vec3 color;
    void main(){ float fade = max(0.0, 1.0 - 2.0 * length(gl_PointCoord - vec2(.5)));
      gl_FragColor = vec4(color, fade * fade * .7); }`,
  });
  const particles = new THREE.Points(geometry, material);
  particles.frustumCulled = false;
  particles.visible = false;
  return particles;
}

function moveParticles(particles, time) {
  const position = particles.geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const phase = (time * .66 + i * .079) % 1;
    const spread = .026 + .075 * phase;
    position.setXYZ(i, Math.sin(i * 4.2) * spread, -.40 - phase * .19, Math.cos(i * 2.3) * spread);
  }
  position.needsUpdate = true;
}

export function mountMascot(element, options = {}) {
  if (!element) throw new TypeError('O elemento de exibição do mascote é obrigatório.');
  let lastRenderStatus;
  function reportRenderStatus(mode, reason) {
    if (lastRenderStatus === reason) return;
    lastRenderStatus = reason;
    options.onRenderStatus?.({ mode, reason });
  }
  const status = document.createElement('span');
  status.className = 'astras-mascot-status';
  status.setAttribute('role', 'status');
  status.textContent = 'Carregando mascote 3D…';
  status.hidden = Boolean(options.externalFallback);
  element.classList.add('astras-mascot');
  element.append(status);

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: options.quality !== 'low', powerPreference: 'low-power' });
  } catch {
    status.textContent = 'A renderização do mascote requer WebGL 2.';
    reportRenderStatus('poster', 'webgl-unavailable');
    return {
      setState() {}, setAppearance() {}, playMotion() {}, setPointer() {}, setSuspended() {}, setVoiceLevel() {}, setLocomotion() {},
      loadModel: async () => { throw new Error(status.textContent); }, dispose: () => status.remove(),
    };
  }
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.01;
  renderer.domElement.setAttribute('aria-label', 'Modelo 3D do mascote A.S.T.R.A.S.');
  if (options.interactive === false) renderer.domElement.style.pointerEvents = 'none';
  element.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  const sky = new THREE.HemisphereLight('#e9f4ff', '#334661', 1.42);
  const key = new THREE.DirectionalLight('#effaff', 1.78);
  key.position.set(-2, 4, 4);
  const rim = new THREE.DirectionalLight('#659efb', 2.1);
  rim.position.set(2, 1, -2);
  const fill = new THREE.DirectionalLight('#82ccff', 1.5);
  fill.position.set(2, -.2, 3);
  scene.add(sky, key, rim, fill);
  const studio = new RoomEnvironment();
  const envGenerator = new THREE.PMREMGenerator(renderer);
  const environmentSize = { low: 64, balanced: 128, high: 256 }[options.quality] ?? 128;
  let environmentMap;
  try {
    environmentMap = envGenerator.fromScene(studio, .06, .1, 100, { size: environmentSize });
    scene.environment = environmentMap.texture;
  } catch (error) {
    console.warn('Reflexos do mascote indisponíveis.', error);
  } finally {
    studio.dispose();
    envGenerator.dispose();
  }

  const camera = new THREE.PerspectiveCamera(33, 1, .03, 15);
  const stage = new THREE.Group();
  const modelHolder = new THREE.Group();
  const modelCenter = new THREE.Group();
  modelHolder.add(modelCenter);
  const particles = makeParticles();
  stage.add(modelHolder, particles);
  scene.add(stage);
  const loader = new GLTFLoader();
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let appearance = { ...defaults, ...options };
  let root;
  let materials = [];
  let nodes = {};
  let clips = new Map();
  let mixer;
  let action;
  let state = 'idle';
  let voiceLevel = 0;
  let elapsed = 0;
  let lastFrame = 0;
  let lastRender = 0;
  let nextWave = 12;
  let frame = 0;
  let frameWidth = 0;
  let frameHeight = 0;
  let frameRatio = 0;
  let pointerX = 0;
  let pointerY = 0;
  let orbitX = 0;
  let orbitY = 0;
  let drag;
  let motion;
  let locomotion;
  let visible = true;
  let suspended = false;
  let disposed = false;
  let modelLoad = 0;
  let hasFrame = false;
  let renderingUnavailable = false;

  function setAppearance(update = {}) {
    appearance = { ...appearance, ...update };
    for (const [name, min, max] of [['glow', 0, 3], ['reflection', 0, 2], ['scale', .5, 1.35],
      ['speed', .25, 3], ['fps', 12, 60]]) {
      appearance[name] = appearanceValue(appearance[name], defaults[name], min, max);
    }
    modelHolder.scale.setScalar(appearance.scale);
    const particleColor = colorPattern.test(appearance.light ?? '') ? appearance.light : '#61ddff';
    particles.material.uniforms.color.value.set(particleColor);
    for (const { material, part, baseColor, baseEmission } of materials) {
      material.envMapIntensity = appearance.reflection;
      const custom = colorPattern.test(appearance[part] ?? '') ? appearance[part] : null;
      if (baseColor) material.color.copy(baseColor);
      if (baseEmission) material.emissive.copy(baseEmission);
      if (custom && baseColor) material.color.set(custom);
      if (custom && baseEmission && baseEmission.getHex() !== 0) material.emissive.set(custom);
    }
    sizeRenderer();
    refresh();
  }

  function active() {
    const inView = options.visibilityManaged || (visible && !document.hidden);
    return inView && !suspended && !renderingUnavailable && frameWidth > 0 && frameHeight > 0 && !disposed;
  }

  function sizeRenderer() {
    const width = element.clientWidth;
    const height = element.clientHeight;
    if (!width || !height || disposed) return;
    const ratio = Math.min(window.devicePixelRatio || 1, qualityRatio[appearance.quality] ?? qualityRatio.balanced);
    if (width === frameWidth && height === frameHeight && ratio === frameRatio) return;
    frameWidth = width;
    frameHeight = height;
    frameRatio = ratio;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const distance = Math.max(2.13, 1.63 / camera.aspect);
    camera.position.set(.09, .11, distance);
    camera.lookAt(0, -.02, 0);
    camera.updateProjectionMatrix();
  }

  function orient(nodeName, x = 0, y = 0, z = 0) {
    nodes[nodeName]?.rotation.set(x, y, z);
  }

  function draw(now) {
    const dt = lastFrame ? Math.min((now - lastFrame) / 1000, .12) : .016;
    lastFrame = now;
    const timeStep = reducedMotion.matches ? 0 : dt * appearance.speed;
    elapsed += timeStep;
    const profile = appearance.personality?.profile ?? appearance.personality;
    const mood = ['gamer', 'casual', 'amigavel', 'friendly'].includes(profile) ? 1 : .65;
    if (state === 'idle' && appearance.spontaneous && elapsed >= nextWave && !motion) {
      nextWave = elapsed + 17 + Math.random() * 18;
      playMotion('wave');
    }
    if (motion && now >= motion.until) motion = undefined;
    const kind = motion?.name ?? locomotion?.name;
    const dozing = state === 'sleep' || kind === 'sleep';
    const resting = dozing || state === 'resting' || kind === 'sit' || kind === 'rest';
    const striding = kind === 'walk' || kind === 'run';
    const flying = kind === 'flight';
    const heading = locomotion?.heading ?? 0;
    const step = reducedMotion.matches || !striding ? 0 : Math.sin(elapsed * (kind === 'run' ? 13.2 : 8.2));
    const talking = state === 'speaking';
    const pulse = reducedMotion.matches ? 0 : Math.sin(elapsed * (talking ? 10 : 2.3));
    const easing = 1 - Math.exp(-dt * 8);
    const blend = (from, to) => THREE.MathUtils.lerp(from, to, easing);
    const motionTilt = (flying ? .19 : kind === 'run' ? .12 : striding ? .072 : 0) * (heading || .7);
    const gaitLift = Math.abs(step) * (kind === 'run' ? .042 : .024) - .01;
    const elevation = striding ? gaitLift : .03 * pulse * mood + (flying ? .075 : 0);
    stage.position.y = blend(stage.position.y, resting ? -.05 : elevation);
    stage.rotation.set(blend(stage.rotation.x, orbitX + (resting ? .08 : 0)),
      blend(stage.rotation.y, orbitY + pointerX * (dozing ? 0 : .12) + heading * (flying ? .57 : striding ? .41 : 0)),
      blend(stage.rotation.z, -motionTilt - step * .022 + (state === 'thinking' ? .045 : 0)));

    if (action?.isRunning() && !reducedMotion.matches) {
      mixer.update(timeStep);
    } else {
      if (action) { action.stop(); action = undefined; }
      const lookDown = dozing ? .26 : state === 'thinking' ? -.08 : pointerY * .16;
      orient('HeadPivot', lookDown, dozing ? 0 : pointerX * .21, state === 'listening' ? .1 : pulse * .027 * mood);
      const swing = step * (kind === 'run' ? .42 : .26);
      orient('LeftShoulderPivot', flying ? -.20 : swing, 0, talking ? -.12 * Math.abs(pulse) - voiceLevel * .17 : 0);
      orient('RightShoulderPivot', flying ? -.20 : -swing, 0, talking ? .16 * Math.abs(pulse) + voiceLevel * .19 : 0);
      orient('LeftElbowPivot', talking ? .12 + .08 * pulse : Math.max(0, -swing * .75), 0, 0);
      orient('RightElbowPivot', talking ? .16 - .08 * pulse : Math.max(0, swing * .75), 0, 0);
      orient('LeftGripperPivot', 0, 0, talking ? -.12 * voiceLevel : swing * .19);
      orient('RightGripperPivot', 0, 0, talking ? .12 * voiceLevel : swing * .19);
      orient('ThrusterPivot', flying ? -.12 : 0, 0, -motionTilt * .48 + step * .026);
      const phase = elapsed % 5.4;
      const blink = !reducedMotion.matches && phase > .11 && phase < .23 ? Math.abs(phase - .17) * 15 : 1;
      for (const eye of ['LeftEyePivot', 'RightEyePivot']) {
        if (nodes[eye]) nodes[eye].scale.y = dozing ? .095 : Math.max(.095, blink);
      }
    }

    const thinking = state === 'thinking';
    const gain = dozing ? .12 : talking ? .85 + Math.abs(pulse) * .3 + voiceLevel * .75 : thinking ? .85 + pulse * .16
      : flying ? 1.25 : striding ? .95 + Math.abs(step) * .15 : 1;
    fill.color.set(emotionLight[state]);
    fill.intensity = gain * 1.28;
    rim.color.set(colorPattern.test(appearance.light ?? '') ? appearance.light : '#659efb');
    for (const { material, part, baseIntensity } of materials) {
      const brightness = part === 'eyes' || part === 'light' ? .56 : .84;
      if (typeof baseIntensity === 'number') material.emissiveIntensity = baseIntensity * appearance.glow * gain * brightness;
    }
    particles.visible = Boolean(appearance.particles && !resting && !reducedMotion.matches);
    if (particles.visible) moveParticles(particles, elapsed);
    renderer.render(scene, camera);
  }

  function invalidateFrame(reason) {
    hasFrame = false;
    renderingUnavailable = true;
    status.hidden = Boolean(options.externalFallback);
    status.textContent = 'A renderização 3D do mascote está indisponível.';
    reportRenderStatus('poster', reason);
  }

  function renderSafely(now) {
    try {
      draw(now);
      if (!hasFrame) {
        if (renderer.getContext().isContextLost()) { invalidateFrame('context-lost'); return; }
        hasFrame = true;
        status.hidden = true;
        reportRenderStatus('3d', 'rendered');
      }
    } catch (error) {
      console.warn('Falha ao renderizar o mascote 3D.', error);
      invalidateFrame('render-failed');
    }
  }

  function renderLoop(now) {
    frame = 0;
    if (!active() || !root) return;
    if (now - lastRender >= 1000 / appearance.fps - 1) {
      renderSafely(now);
      lastRender = now;
    }
    if (!reducedMotion.matches && active() && !frame) frame = window.requestAnimationFrame(renderLoop);
  }

  function refresh() {
    if (!active() || !root) {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
      return;
    }
    if (reducedMotion.matches || (options.visibilityManaged && !hasFrame)) renderSafely(performance.now());
    if (!reducedMotion.matches && active() && !frame) frame = window.requestAnimationFrame(renderLoop);
  }

  function setState(next) {
    const known = Object.hasOwn(emotionLight, next);
    if (known) state = next;
    refresh();
  }

  function playMotion(name) {
    if (!Object.hasOwn(motionDurations, name)) return;
    motion = { name, until: performance.now() + motionDurations[name] / appearance.speed };
    action?.stop();
    action = undefined;
    const clip = clips.get(loadedClips[name]);
    if (clip && !reducedMotion.matches) {
      action = mixer.clipAction(clip);
      action.reset().setLoop(THREE.LoopOnce, 1).play();
    }
    refresh();
  }

  function setPointer(x, y) {
    pointerX = clamp(Number.isFinite(x) ? x : 0, -1, 1);
    pointerY = clamp(Number.isFinite(y) ? y : 0, -1, 1);
    refresh();
  }

  async function loadModel(file) {
    const generation = ++modelLoad;
    status.hidden = Boolean(options.externalFallback);
    status.textContent = 'Carregando mascote 3D…';
    try {
      const loaded = file ? await readLocalModel(file, loader) : await loader.loadAsync(officialModel);
      if (disposed || modelLoad !== generation) {
        disposeScene(loaded.scene);
        return;
      }
      const bounds = new THREE.Box3().setFromObject(loaded.scene);
      const center = bounds.getCenter(new THREE.Vector3());
      const extents = bounds.getSize(new THREE.Vector3());
      const diameter = Math.max(extents.x, extents.y, extents.z);
      if (!(diameter > 0) || !Number.isFinite(diameter)) {
        disposeScene(loaded.scene);
        throw new Error('O GLB não contém geometria visível.');
      }
      mixer?.stopAllAction();
      if (root) {
        modelCenter.remove(root);
        disposeScene(root);
      }
      root = loaded.scene;
      modelCenter.add(root);
      modelCenter.scale.setScalar(1 / diameter);
      modelCenter.position.copy(center).multiplyScalar(-1 / diameter);
      nodes = Object.fromEntries(pivotNames.map(name => [name, root.getObjectByName(name)]));
      clips = new Map(loaded.animations.map(clip => [clip.name, clip]));
      mixer = new THREE.AnimationMixer(root);
      action = undefined;
      materials = originalMaterials(root);
      status.hidden = true;
      status.textContent = '';
      setAppearance();
    } catch (error) {
      if (!disposed && modelLoad === generation) {
        status.textContent = file ? `Falha ao importar o GLB. ${error.message}` : 'Não foi possível carregar o mascote oficial.';
        if (!file && !root) reportRenderStatus('poster', 'model-unavailable');
      }
      throw error;
    }
  }

  const resize = new ResizeObserver(() => {
    if (!element.clientWidth || !element.clientHeight) frameWidth = frameHeight = 0;
    sizeRenderer();
    refresh();
  });
  const intersection = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    refresh();
  });
  resize.observe(element);
  intersection.observe(element);
  document.addEventListener('visibilitychange', refresh);
  reducedMotion.addEventListener('change', refresh);
  const canvas = renderer.domElement;
  if (options.interactive !== false) {
    canvas.addEventListener('pointerdown', event => {
      drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, orbitX, orbitY };
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', event => {
      const rect = canvas.getBoundingClientRect();
      setPointer((event.clientX - rect.left) / rect.width * 2 - 1, (event.clientY - rect.top) / rect.height * 2 - 1);
      if (drag && options.orbit !== false) {
        orbitY = drag.orbitY + (event.clientX - drag.startX) * .011;
        orbitX = clamp(drag.orbitX + (event.clientY - drag.startY) * .008, -.65, .65);
        refresh();
      }
    });
    canvas.addEventListener('pointerup', event => {
      if (drag && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) playMotion('wave');
      drag = undefined;
    });
    canvas.addEventListener('pointercancel', () => { drag = undefined; });
    canvas.addEventListener('pointerleave', () => { if (!drag) setPointer(0, 0); });
  }
  function handleContextLost(event) {
    event.preventDefault();
    if (disposed) return;
    invalidateFrame('context-lost');
    refresh();
  }
  function handleContextRestored() {
    renderingUnavailable = false;
    refresh();
  }
  canvas.addEventListener('webglcontextlost', handleContextLost);
  canvas.addEventListener('webglcontextrestored', handleContextRestored);
  setAppearance(options);
  loadModel().catch(() => {});
  return {
    setState, setAppearance, playMotion, loadModel, setPointer,
    setLocomotion(name, heading = 0) {
      locomotion = ['walk', 'run', 'flight'].includes(name) ? { name, heading: clamp(heading, -1, 1) } : undefined;
      refresh();
    },
    setVoiceLevel(level) { voiceLevel = clamp(Number.isFinite(level) ? level : 0, 0, 1); },
    setSuspended(value) { suspended = Boolean(value); refresh(); },
    dispose() {
      if (disposed) return;
      disposed = true;
      resize.disconnect();
      intersection.disconnect();
      document.removeEventListener('visibilitychange', refresh);
      reducedMotion.removeEventListener('change', refresh);
      if (frame) window.cancelAnimationFrame(frame);
      mixer?.stopAllAction();
      disposeScene(scene);
      environmentMap?.dispose();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
      status.remove();
    },
  };
}
