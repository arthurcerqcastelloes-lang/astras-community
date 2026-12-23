import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export function viewModel(container, url) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    container.textContent = 'WebGL indisponível. Selecione a prévia PNG.';
    return () => {};
  }
  container.append(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
  camera.position.set(3, 2.7, 10);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.9, 0);
  controls.update();
  const sun = new THREE.DirectionalLight(0xffe4c6, 3);
  sun.position.set(4, 5, 4);
  scene.add(new THREE.HemisphereLight(0xd3f3ff, 0x94a4cc, 2), sun);
  const resize = new ResizeObserver(() => {
    camera.aspect = container.clientWidth / Math.max(container.clientHeight, 1);
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight, false);
  });
  resize.observe(container);
  let live = true;
  function dispose(model) {
    model.traverse((o) => {
      o.geometry?.dispose();
      o.material?.map?.dispose();
      o.material?.dispose();
    });
  }
  new GLTFLoader().load(
    url,
    (gltf) => {
      if (!live) return dispose(gltf.scene);
      scene.add(gltf.scene);
      const mixer = new THREE.AnimationMixer(gltf.scene);
      for (const clip of gltf.animations) mixer.clipAction(clip).play();
      let last = 0;
      renderer.setAnimationLoop((t) => {
        if (t - last < 33 || document.hidden) return;
        mixer.update(Math.min(0.1, (t - last) / 1000));
        last = t;
        renderer.render(scene, camera);
      });
    },
    undefined,
    () => {
      if (live) container.textContent = 'Falha ao carregar o modelo.';
    },
  );
  return () => {
    live = false;
    resize.disconnect();
    controls.dispose();
    renderer.setAnimationLoop(null);
    dispose(scene);
    renderer.dispose();
  };
}
