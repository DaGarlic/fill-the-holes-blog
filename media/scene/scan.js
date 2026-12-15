// Scroll-driven pothole scene: tilt, laser scan, road plane, fill.
// The road picture and hole outline come from one frame of the demo video.
// The shape of the hole's floor is invented (no depth data was saved) and exaggerated.
import * as THREE from '../vendor/three.module.min.js';

const SIZE = 4;          // width of the road slab, scene units
const DEPTH = 0.62;      // drawn depth of the hole, about four times the real 2.2 cm
const LITRES = 2.1;      // measured by the app for this hole

const clamp = (v) => Math.min(1, Math.max(0, v));
const ramp = (p, a, b) => { const t = clamp((p - a) / (b - a)); return t * t * (3 - 2 * t); };

export async function start(section) {
  const canvas = section.querySelector('canvas');
  const steps = [...section.querySelectorAll('.scan-steps li')];
  const counter = section.querySelector('[data-litres]');

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);

  const loader = new THREE.TextureLoader();
  const [road, depth, cement] = await Promise.all(
    ['road.jpg', 'depth.png', '../img/fill-cement.jpg'].map((f) => loader.loadAsync(new URL(f, import.meta.url).href)));
  road.anisotropy = renderer.capabilities.getMaxAnisotropy();
  cement.wrapS = cement.wrapT = THREE.MirroredRepeatWrapping;

  // Depth values on the CPU too, to add up the volume for the litre counter.
  const probe = document.createElement('canvas');
  probe.width = probe.height = 128;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(depth.image, 0, 0, 128, 128);
  const d = ctx.getImageData(0, 0, 128, 128).data.filter((_, i) => i % 4 === 0).map((v) => v / 255);
  const total = d.reduce((s, v) => s + v, 0);
  const filled = (level) => d.reduce((s, v) => s + Math.max(0, level * -1 < v ? v + level : 0), 0) / total;

  const common = {
    uDepth: { value: depth }, uD: { value: DEPTH }, uScan: { value: -3 }, uScanOn: { value: 0 },
    uColour: { value: 0 }, uDots: { value: 0 }, uPlane: { value: 0 }, uLevel: { value: -DEPTH },
  };
  const mat = (o) => new THREE.ShaderMaterial({ ...o, uniforms: { ...common, ...o.uniforms } });

  const grid = new THREE.PlaneGeometry(SIZE, SIZE, 255, 255).rotateX(-Math.PI / 2);

  scene.add(new THREE.Mesh(grid, mat({
    uniforms: { uMap: { value: road } },
    vertexShader: `uniform sampler2D uDepth; uniform float uD; varying vec2 vUv; varying vec3 vPos;
      void main(){ vUv=uv; vec3 p=position; p.y=-texture2D(uDepth,uv).r*uD; vPos=p;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: `uniform sampler2D uMap,uDepth; uniform float uD,uScan,uScanOn,uColour; varying vec2 vUv; varying vec3 vPos;
      vec3 heat(float t){ vec3 a=vec3(0.10,0.75,0.85), b=vec3(0.98,0.85,0.20), c=vec3(0.90,0.18,0.12);
        return t<0.5 ? mix(a,b,t*2.0) : mix(b,c,t*2.0-1.0); }
      void main(){
        float e=1.0/384.0, h=texture2D(uDepth,vUv).r;
        float dx=texture2D(uDepth,vUv+vec2(e,0.0)).r-texture2D(uDepth,vUv-vec2(e,0.0)).r;
        float dy=texture2D(uDepth,vUv+vec2(0.0,e)).r-texture2D(uDepth,vUv-vec2(0.0,e)).r;
        float k=uD/(2.0*e*${SIZE.toFixed(1)});
        vec3 n=normalize(vec3(dx*k,1.0,-dy*k));
        float lit=max(dot(n,normalize(vec3(-0.5,0.75,-0.45))),0.0);
        float inHole=smoothstep(0.0,0.06,h);
        vec3 col=texture2D(uMap,vUv).rgb;
        col*=mix(1.0,(0.42+0.95*lit)*(1.0-0.3*h),inHole);
        col*=1.02;
        col=mix(col,heat(h)*(0.55+0.55*lit),uColour*smoothstep(0.02,0.07,h)*0.9);
        float line=exp(-pow((vPos.x-uScan)/0.05,2.0))*uScanOn;
        col+=vec3(0.15,0.95,1.0)*line;
        gl_FragColor=vec4(col,1.0); }`,
  })));

  // Sides of the slab. The box has no top, so the hole stays visible.
  const side = (c) => new THREE.MeshBasicMaterial({ color: c });
  const box = new THREE.Mesh(new THREE.BoxGeometry(SIZE, 0.85, SIZE),
    [side(0x2f313d), side(0x262833), new THREE.MeshBasicMaterial({ visible: false }), side(0x1a1b24), side(0x3a3c49), side(0x262833)]);
  box.position.y = -0.425;
  scene.add(box);

  // Laser points.
  const N = 80, pos = [], uvs = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const u = (i + 0.5) / N, v = (j + 0.5) / N;
    pos.push((u - 0.5) * SIZE, 0, (0.5 - v) * SIZE); uvs.push(u, v);
  }
  const dots = new THREE.BufferGeometry();
  dots.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  dots.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  const points = new THREE.Points(dots, mat({
    uniforms: { uPx: { value: renderer.getPixelRatio() } }, transparent: true, depthWrite: false,
    vertexShader: `uniform sampler2D uDepth; uniform float uD,uScan,uDots,uPx; varying float vA;
      void main(){ vec3 p=position; p.y=-texture2D(uDepth,uv).r*uD+0.025;
        vA=uDots*step(p.x,uScan); gl_PointSize=2.6*uPx;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: `varying float vA; void main(){
        if(vA<0.01||length(gl_PointCoord-0.5)>0.5) discard; gl_FragColor=vec4(0.45,0.98,1.0,vA*0.85); }`,
  }));
  scene.add(points);

  // Filling: a flat surface at the current level, shown only where the floor is below it.
  scene.add(new THREE.Mesh(grid, mat({
    uniforms: { uCement: { value: cement } },
    vertexShader: `uniform float uLevel; varying vec2 vUv;
      void main(){ vUv=uv; vec3 p=position; p.y=uLevel+0.002;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0); }`,
    fragmentShader: `uniform sampler2D uDepth,uCement; uniform float uD,uLevel; varying vec2 vUv;
      void main(){ float h=texture2D(uDepth,vUv).r;
        if(h<0.012 || -h*uD>uLevel || uLevel<=-uD+0.001) discard;
        vec3 col=texture2D(uCement,vUv*2.0).rgb;
        float edge=clamp((uLevel+h*uD)/0.05,0.0,1.0);
        gl_FragColor=vec4(col*(0.7+0.35*edge),1.0); }`,
  })));

  // The fitted road plane.
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2), mat({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `uniform float uPlane; varying vec2 vUv;
      void main(){ vec2 g=abs(fract(vUv*10.0-0.5)-0.5)/fwidth(vUv*10.0);
        float line=1.0-min(min(g.x,g.y),1.0);
        gl_FragColor=vec4(0.98,0.70,0.0,uPlane*(0.14+0.75*line)); }`,
  }));
  scene.add(plane);

  let w = 0, h = 0;
  function resize() {
    w = canvas.clientWidth; h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Push the model to the right so the text on the left does not cover it.
    camera.setViewOffset(w, h, -Math.min(w * 0.17, 230), 0, w, h);
    camera.updateProjectionMatrix();
  }

  function draw(p) {
    const tilt = ramp(p, 0.02, 0.24);
    const elev = THREE.MathUtils.degToRad(88 - 46 * tilt);
    const turn = THREE.MathUtils.degToRad(-32 * ramp(p, 0.05, 1.0));
    const radius = 10.2 * Math.max(1, 1.25 / camera.aspect);
    camera.position.set(Math.sin(turn) * Math.cos(elev), Math.sin(elev), Math.cos(turn) * Math.cos(elev)).multiplyScalar(radius);
    camera.lookAt(0, -0.2, 0);

    const sweep = ramp(p, 0.25, 0.45);
    common.uScan.value = -2.2 + 4.4 * sweep;
    common.uScanOn.value = p > 0.25 && p < 0.46 ? 1 : 0;
    common.uDots.value = ramp(p, 0.25, 0.28) * (1 - ramp(p, 0.55, 0.64));
    common.uPlane.value = ramp(p, 0.5, 0.56) * (1 - ramp(p, 0.76, 0.84));
    plane.position.y = 0.006 + 1.3 * (1 - ramp(p, 0.5, 0.64));
    common.uColour.value = ramp(p, 0.6, 0.72) * (1 - ramp(p, 0.9, 0.97));
    const level = -DEPTH * (1 - ramp(p, 0.77, 0.96));
    common.uLevel.value = level;
    counter.textContent = (LITRES * filled(level / DEPTH)).toFixed(1);

    const step = Math.min(3, Math.floor(p * 4));
    steps.forEach((li, i) => li.classList.toggle('on', i === step));
    renderer.render(scene, camera);
  }

  const target = () => {
    const r = section.getBoundingClientRect(), pin = section.querySelector('.scan-pin').offsetHeight;
    return clamp((parseFloat(getComputedStyle(section).getPropertyValue('--nav')) - r.top) / (r.height - pin));
  };

  let now = -1, running = false;
  function tick() {
    const t = target();
    const next = now < 0 ? t : now + (t - now) * 0.16;
    if (Math.abs(next - now) > 0.0002) { now = next; draw(now); }
    if (running) requestAnimationFrame(tick);
  }
  new IntersectionObserver(([e]) => {
    if (e.isIntersecting && !running) { running = true; requestAnimationFrame(tick); }
    else if (!e.isIntersecting) running = false;
  }).observe(section);
  window.addEventListener('resize', () => { resize(); draw(Math.max(now, 0)); });

  resize();
  now = target();
  draw(now);
}
