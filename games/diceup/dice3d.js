// DiceUp dice drawn with WebGL: two rounded cubes with real light and a soft shadow on the table.
// One renderer is reused for the whole game; its canvas moves into whichever .dice box is on screen.
// If WebGL or the three.js download is not available, load() returns false and game.js keeps its CSS dice.

const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';
let T = null;              // the three.js module
let renderer, scene, camera, dice = [], loadP = null;
let shown = [1, 1], skinNow = 'classic', box = null, rolling = false;

// Face colours for each dice skin from the hub shop.
const SKINS = {
    classic: { face: ['#fffdf7', '#ece5d6'], pip: '#2c2440', rough: 0.45, metal: 0 },
    obsidian: { face: ['#3a3a46', '#121218'], pip: '#e7c35a', rough: 0.25, metal: 0.1 },
    ruby: { face: ['#ff6b80', '#b0142f'], pip: '#fff6f6', rough: 0.2, metal: 0 },
    'jade-stone': { face: ['#5fcf98', '#1f7c56'], pip: '#f6efd6', rough: 0.35, metal: 0, veins: '#0e5a3e' },
    glacier: { face: ['#ffffff', '#9fd2f2'], pip: '#1b2d5a', rough: 0.3, metal: 0 },
    bullion: { face: ['#ffe9a0', '#c98d1e'], pip: '#4a2e05', rough: 0.3, metal: 0.55 },
    starlit: { face: ['#303780', '#10133a'], pip: '#eef0ff', rough: 0.35, metal: 0, stars: true }
};
const PIPS = { 1: [[.5, .5]], 2: [[.27, .27], [.73, .73]], 3: [[.27, .27], [.5, .5], [.73, .73]], 4: [[.27, .27], [.73, .27], [.27, .73], [.73, .73]], 5: [[.27, .27], [.73, .27], [.5, .5], [.27, .73], [.73, .73]], 6: [[.27, .24], [.73, .24], [.27, .5], [.73, .5], [.27, .76], [.73, .76]] };
// BoxGeometry material order is +x, -x, +y, -y, +z, -z. Opposite faces add up to 7.
const FACE_VALUES = [2, 5, 3, 4, 1, 6];

export function load() {
    if (loadP) return loadP;
    loadP = (async () => {
        try {
            const test = document.createElement('canvas');
            if (!(test.getContext('webgl2') || test.getContext('webgl'))) return false;
            T = await import(THREE_URL);
            setup();
            return true;
        } catch (e) { console.warn('3D dice unavailable, using flat dice', e); return false; }
    })();
    return loadP;
}

// A rounded cube: a subdivided box whose vertices are pulled onto a rounded shell.
function roundedBox(size, radius, seg) {
    const g = new T.BoxGeometry(size, size, size, seg, seg, seg);
    const p = g.attributes.position, n = g.attributes.normal, h = size / 2 - radius;
    const v = new T.Vector3(), inner = new T.Vector3();
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        inner.set(Math.max(-h, Math.min(h, v.x)), Math.max(-h, Math.min(h, v.y)), Math.max(-h, Math.min(h, v.z)));
        const d = v.sub(inner).normalize();
        n.setXYZ(i, d.x, d.y, d.z);
        p.setXYZ(i, inner.x + d.x * radius, inner.y + d.y * radius, inner.z + d.z * radius);
    }
    p.needsUpdate = true; n.needsUpdate = true;
    return g;
}

function faceTexture(skin, value) {
    const S = 256, c = document.createElement('canvas'); c.width = c.height = S;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, S, S); g.addColorStop(0, skin.face[0]); g.addColorStop(1, skin.face[1]);
    x.fillStyle = g; x.fillRect(0, 0, S, S);
    if (skin.veins) { x.strokeStyle = skin.veins; x.globalAlpha = .35; x.lineWidth = 6; for (let i = 0; i < 4; i++) { x.beginPath(); x.moveTo(Math.random() * S, 0); x.bezierCurveTo(Math.random() * S, S * .3, Math.random() * S, S * .7, Math.random() * S, S); x.stroke(); } x.globalAlpha = 1; }
    if (skin.stars) { x.fillStyle = '#fff'; for (let i = 0; i < 22; i++) { x.globalAlpha = .4 + Math.random() * .6; x.beginPath(); x.arc(Math.random() * S, Math.random() * S, Math.random() * 2 + .6, 0, 7); x.fill(); } x.globalAlpha = 1; }
    for (const [px, py] of PIPS[value]) {
        const r = S * .095, cx = px * S, cy = py * S;
        const pg = x.createRadialGradient(cx - r * .3, cy - r * .3, r * .1, cx, cy, r);
        pg.addColorStop(0, skin.pip); pg.addColorStop(1, shade(skin.pip, -0.35));
        x.fillStyle = pg; x.beginPath(); x.arc(cx, cy, r, 0, Math.PI * 2); x.fill();
    }
    const t = new T.CanvasTexture(c);
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
    return t;
}
function shade(hex, k) {
    const n = parseInt(hex.slice(1), 16), f = v => Math.max(0, Math.min(255, Math.round(v * (1 + k))));
    return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
const matCache = {};
function materials(id) {
    if (matCache[id]) return matCache[id];
    const skin = SKINS[id] || SKINS.classic;
    return (matCache[id] = FACE_VALUES.map(v => new T.MeshStandardMaterial({ map: faceTexture(skin, v), roughness: skin.rough, metalness: skin.metal })));
}

function setup() {
    renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.domElement.className = 'dice3d';
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(28, 2, 0.1, 50);
    camera.position.set(0, 4.3, 3.2);
    camera.lookAt(0, 0.2, 0.1);
    scene.add(new T.HemisphereLight(0xffffff, 0x3a3358, 1.5));
    const sun = new T.DirectionalLight(0xffffff, 2.1);
    sun.position.set(-2.5, 7, 3.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 20 });
    sun.shadow.radius = 4;
    scene.add(sun);
    const floor = new T.Mesh(new T.PlaneGeometry(14, 14), new T.ShadowMaterial({ opacity: 0.38 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    scene.add(floor);
    const geo = roundedBox(1, 0.17, 6);
    dice = [0, 1].map(() => { const m = new T.Mesh(geo, materials('classic')); m.castShadow = true; scene.add(m); return m; });
}

// Turn that puts face `value` on top, plus a small fixed twist so resting dice look natural.
const REST_X = [-0.72, 0.72], REST_Z = [0.05, -0.1], TWIST = [0.32, -0.26];
function topQuat(value, twist) {
    const q = new T.Quaternion(), e = new T.Euler();
    if (value === 3) e.set(0, 0, 0);
    else if (value === 4) e.set(Math.PI, 0, 0);
    else if (value === 1) e.set(-Math.PI / 2, 0, 0);
    else if (value === 6) e.set(Math.PI / 2, 0, 0);
    else if (value === 2) e.set(0, 0, Math.PI / 2);
    else e.set(0, 0, -Math.PI / 2);
    q.setFromEuler(e);
    return new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), twist).multiply(q);
}
function place(i, value) {
    dice[i].quaternion.copy(topQuat(value, TWIST[i]));
    dice[i].position.set(REST_X[i], 0.5, REST_Z[i]);
}
function setSkin(id) {
    const key = SKINS[id] ? id : 'classic';
    if (key === skinNow) return;
    skinNow = key;
    dice.forEach(d => { d.material = materials(key); });
}
function fit() {
    if (!box) return;
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    const cv = renderer.domElement;
    if (cv.width !== Math.round(w * renderer.getPixelRatio()) || cv.height !== Math.round(h * renderer.getPixelRatio())) {
        renderer.setSize(w, h, false);
        camera.aspect = w / h; camera.updateProjectionMatrix();
    }
}
const draw = () => { fit(); renderer.render(scene, camera); };
addEventListener('resize', () => { if (box && !rolling) draw(); });

// Shows the dice in `host` (the .dice box). values null keeps the faces already shown.
export function show(host, values, skin) {
    if (!renderer) return;
    box = host;
    host.appendChild(renderer.domElement);
    setSkin(skin);
    if (rolling) return;
    if (values) shown = values.slice(0, 2);
    shown.forEach((v, i) => place(i, v));
    draw();
}

// The throw: both dice fly in from the sides, bounce twice and tumble until `final` is on top.
export function roll(final, skin, ms = 1300) {
    if (!renderer || !box) return Promise.resolve();
    setSkin(skin);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { shown = final.slice(0, 2); show(box, shown, skin); return Promise.resolve(); }
    rolling = true;
    const plan = dice.map((d, i) => {
        const side = i ? 1 : -1;
        return {
            from: new T.Vector3(side * 3.4, 0.5, -1.8 + Math.random() * 0.6),
            to: new T.Vector3(REST_X[i], 0.5, REST_Z[i]),
            end: topQuat(final[i], TWIST[i]),
            axis: new T.Vector3(Math.random() - 0.5, Math.random() * 0.4, Math.random() - 0.5).normalize(),
            spin: Math.PI * (4 + Math.random() * 2) * (i ? -1 : 1),
            delay: i * 70
        };
    });
    const start = performance.now(), spinQ = new T.Quaternion();
    return new Promise(resolve => {
        const frame = (now) => {
            let done = true;
            plan.forEach((p, i) => {
                const t = Math.max(0, Math.min(1, (now - start - p.delay) / (ms - p.delay)));
                if (t < 1) done = false;
                const ease = 1 - Math.pow(1 - t, 3);
                const d = dice[i];
                d.position.lerpVectors(p.from, p.to, ease);
                d.position.y = 0.5 + 1.9 * Math.pow(1 - t, 1.7) * Math.abs(Math.cos(t * Math.PI * 2.5));
                spinQ.setFromAxisAngle(p.axis, p.spin * (1 - ease));
                d.quaternion.copy(p.end).multiply(spinQ);
            });
            draw();
            if (!done) requestAnimationFrame(frame);
            else { rolling = false; shown = final.slice(0, 2); resolve(); }
        };
        requestAnimationFrame(frame);
    });
}
