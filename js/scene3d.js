(() => {
  const stateMeshes = new Map();
  const armyMeshes = new Map();
  const lastArmyStates = new Map();
  const lastArmyStrength = new Map();
  const effects = [];
  const travelLines = new Map();
  let scene, camera, renderer, root, mapGroup, unitGroup, effectGroup, animationId;
  let host, geojson, game, callbacks = {};
  let mapBox;
  let yaw = 0.35, pitch = 0.88, distance = 520, dragging = false, lastPointer = null;
  let settings = { rotate: true, quality: "balanced" };

  const palette = {
    player: 0xd4b46b,
    playerBody: 0x5d9c7b,
    enemy: 0xc35f58,
    enemyBody: 0x8d403d,
    metal: 0x9aa99c,
    dark: 0x15231e,
    glow: 0xf4d789
  };

  function bounds() {
    const points = [];
    const visit = (coords) => Array.isArray(coords[0]) ? coords.forEach(visit) : points.push(coords);
    geojson.features.forEach((feature) => visit(feature.geometry.coordinates[0]));
    const xs = points.map((point) => point[0]);
    const ys = points.map((point) => point[1]);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  }

  function project(point, box) {
    return [((point[0] - box.minX) / (box.maxX - box.minX) - 0.5) * 520, ((point[1] - box.minY) / (box.maxY - box.minY) - 0.5) * 390];
  }

  function center(feature, box) {
    const ring = feature.geometry.coordinates[0];
    const total = ring.reduce((sum, point) => [sum[0] + point[0], sum[1] + point[1]], [0, 0]);
    return project([total[0] / ring.length, total[1] / ring.length], box);
  }

  function makeState(feature, id, box) {
    const shape = new THREE.Shape();
    feature.geometry.coordinates[0].forEach((point, index) => {
      const [x, z] = project(point, box);
      if (index === 0) shape.moveTo(x, z); else shape.lineTo(x, z);
    });
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: true, bevelSegments: 1, bevelSize: 1.5, bevelThickness: 1.5 });
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x234a3a, roughness: 0.78, metalness: 0.08, transparent: true, opacity: 0.95 }));
    mesh.userData = { kind: "state", id };
    mesh.position.y = 3;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: 0x7fae95, transparent: true, opacity: 0.48 })));
    mapGroup.add(mesh);
    stateMeshes.set(id, { mesh, center: center(feature, box) });
  }

  function material(color, roughness = 0.55, metalness = 0.15) {
    return new THREE.MeshStandardMaterial({ color, roughness, metalness });
  }

  function makeTank(color) {
    const tank = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(17, 7, 12), material(color, 0.58, 0.25));
    body.position.y = 7;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(10, 5, 9), material(color, 0.5, 0.3));
    cabin.position.set(-1, 12, 0);
    const turret = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 3.2, 8), material(color, 0.44, 0.35));
    turret.rotation.x = Math.PI / 2;
    turret.position.set(2, 15, 0);
    const barrel = new THREE.Mesh(new THREE.BoxGeometry(13, 1.4, 1.4), material(palette.metal, 0.38, 0.65));
    barrel.position.set(9, 15, 0);
    const wheelMaterial = material(palette.dark, 0.8, 0.1);
    const wheels = [];
    [-6, -2, 2, 6].forEach((x) => [-7, 7].forEach((z) => {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 1.8, 12), wheelMaterial);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, 4, z);
      tank.add(wheel);
      wheels.push(wheel);
    }));
    tank.add(body, cabin, turret, barrel);
    tank.userData.wheels = wheels;
    tank.userData.turret = turret;
    return tank;
  }

  function makeSoldier(color) {
    const soldier = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.8, 7, 7), material(color, 0.72, 0.05));
    body.position.y = 7;
    const head = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 6), material(0xd39c72, 0.9, 0));
    head.position.y = 13;
    const rifle = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 9), material(palette.dark, 0.7, 0.15));
    rifle.rotation.x = Math.PI / 2;
    rifle.position.set(2.4, 8, 2.5);
    soldier.add(body, head, rifle);
    soldier.userData.body = body;
    return soldier;
  }

  function makeArtillery(color) {
    const artillery = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(13, 4, 10), material(color, 0.6, 0.25));
    base.position.y = 5;
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 17, 10), material(palette.metal, 0.4, 0.6));
    barrel.rotation.z = Math.PI / 2.5;
    barrel.position.set(5, 12, 0);
    const wheelMaterial = material(palette.dark, 0.8, 0.1);
    [-5, 5].forEach((x) => {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(3, 3, 2, 12), wheelMaterial);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(x, 4, 6);
      artillery.add(wheel);
    });
    artillery.add(base, barrel);
    return artillery;
  }

  function makeAirSupport(color) {
    const aircraft = new THREE.Group();
    const fuselage = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.2, 18, 10), material(palette.metal, 0.38, 0.7));
    fuselage.rotation.z = Math.PI / 2;
    const wing = new THREE.Mesh(new THREE.BoxGeometry(5, 1, 22), material(color, 0.45, 0.35));
    wing.position.y = 1;
    const tail = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 2), material(color, 0.45, 0.35));
    tail.position.set(-7, 4, 0);
    aircraft.add(fuselage, wing, tail);
    aircraft.position.y = 35;
    aircraft.userData.isAircraft = true;
    return aircraft;
  }

  function makeUnit(army) {
    const item = stateMeshes.get(army.stateId);
    if (!item) return;
    const group = new THREE.Group();
    const color = army.owner === "player" ? palette.player : palette.enemy;
    const bodyColor = army.owner === "player" ? palette.playerBody : palette.enemyBody;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(17, 20, 3, 24), material(color, 0.45, 0.3));
    base.position.y = 3;
    group.add(base);
    const units = army.units || {};
    if (units.armor) {
      const tank = makeTank(bodyColor); tank.position.set(-8, 0, -5); tank.scale.setScalar(0.65); group.add(tank);
    }
    if (units.artillery) {
      const artillery = makeArtillery(bodyColor); artillery.position.set(9, 0, 5); artillery.scale.setScalar(0.6); group.add(artillery);
    }
    const soldierCount = Math.min(3, Math.max(1, units.infantry || 1));
    for (let index = 0; index < soldierCount; index += 1) {
      const soldier = makeSoldier(bodyColor);
      soldier.position.set((index - (soldierCount - 1) / 2) * 8, 0, 9);
      soldier.scale.setScalar(0.55);
      group.add(soldier);
    }
    if (units.air) group.add(makeAirSupport(color));
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 26, 8), material(palette.glow, 0.45, 0.35));
    pole.position.set(12, 18, 0);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(9, 5, 0.5), new THREE.MeshBasicMaterial({ color: army.owner === "player" ? palette.player : palette.enemy }));
    flag.position.set(16, 27, 0);
    group.add(pole, flag);
    group.userData = { kind: "army", id: army.id, base, phase: Math.random() * Math.PI * 2 };
    group.position.set(item.center[0], 15, item.center[1]);
    group.castShadow = true;
    unitGroup.add(group);
    armyMeshes.set(army.id, group);
    lastArmyStates.set(army.id, army.stateId);
    lastArmyStrength.set(army.id, armyStrength(army));
  }

  function armyStrength(army) { return Object.values(army.units || {}).reduce((sum, count) => sum + count, 0); }

  function removeTravelLine(id) {
    const line = travelLines.get(id);
    if (line) { effectGroup.remove(line); line.geometry.dispose(); line.material.dispose(); travelLines.delete(id); }
  }

  function showTravelLine(id, from, to, color) {
    removeTravelLine(id);
    const points = [new THREE.Vector3(from[0], 7, from[1]), new THREE.Vector3((from[0] + to[0]) / 2, 22, (from[1] + to[1]) / 2), new THREE.Vector3(to[0], 7, to[1])];
    const curve = new THREE.CatmullRomCurve3(points);
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(curve.getPoints(24)), new THREE.LineDashedMaterial({ color, dashSize: 7, gapSize: 4, transparent: true, opacity: 0.9 }));
    line.computeLineDistances();
    effectGroup.add(line);
    travelLines.set(id, line);
    setTimeout(() => removeTravelLine(id), 2200);
  }

  function combatPulse(position, color = 0xff8c5c) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(14, 1.8, 8, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.95 }));
    ring.rotation.x = Math.PI / 2;
    ring.position.set(position[0], 8, position[1]);
    effectGroup.add(ring);
    effects.push({ mesh: ring, born: performance.now(), life: 900 });
    const flash = new THREE.PointLight(color, 8, 120, 2);
    flash.position.set(position[0], 28, position[1]);
    effectGroup.add(flash);
    effects.push({ mesh: flash, born: performance.now(), life: 260, light: true });
  }

  function startTravel(army, mesh, target) {
    const from = [mesh.position.x, mesh.position.z];
    const to = [target[0], target[1]];
    mesh.userData.travel = { from, to, started: performance.now(), duration: 1800 };
    showTravelLine(army.id, from, to, army.owner === "player" ? palette.player : palette.enemy);
  }

  function refresh() {
    if (!game || !stateMeshes.size) return;
    stateMeshes.forEach(({ mesh }, id) => {
      const controlled = game.control?.[id] === (game.factionId || "civic-coalition");
      const enemy = game.armies?.some((army) => army.owner === "ai" && army.stateId === id);
      mesh.material.color.setHex(controlled ? 0x477f66 : enemy ? 0x713d3b : 0x234a3a);
      mesh.position.y = game.selectedState === id ? 8 : 3;
    });
    game.armies?.forEach((army) => {
      if (!armyMeshes.has(army.id)) { makeUnit(army); return; }
      const mesh = armyMeshes.get(army.id);
      const target = stateMeshes.get(army.stateId)?.center;
      const oldState = lastArmyStates.get(army.id);
      if (target && oldState && oldState !== army.stateId && !mesh.userData.travel) startTravel(army, mesh, target);
      const strength = armyStrength(army);
      if (lastArmyStrength.has(army.id) && strength < lastArmyStrength.get(army.id)) combatPulse([mesh.position.x, mesh.position.z], army.owner === "player" ? 0xffd36b : 0xff6f63);
      lastArmyStates.set(army.id, army.stateId);
      lastArmyStrength.set(army.id, strength);
      mesh.scale.setScalar(army.id === game.selectedArmyId ? 1.18 : 1);
    });
    armyMeshes.forEach((mesh, id) => {
      if (!game.armies?.some((army) => army.id === id)) { unitGroup.remove(mesh); armyMeshes.delete(id); lastArmyStates.delete(id); lastArmyStrength.delete(id); }
    });
  }

  function cameraPosition() {
    camera.position.set(Math.sin(yaw) * distance, Math.sin(pitch) * distance, Math.cos(yaw) * distance);
    camera.lookAt(0, 0, 0);
  }

  function animate() {
    animationId = requestAnimationFrame(animate);
    const now = performance.now();
    if (settings.rotate && !dragging) yaw += 0.0009;
    armyMeshes.forEach((mesh) => {
      const travel = mesh.userData.travel;
      if (travel) {
        const progress = Math.min(1, (now - travel.started) / travel.duration);
        const eased = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
        mesh.position.x = travel.from[0] + (travel.to[0] - travel.from[0]) * eased;
        mesh.position.z = travel.from[1] + (travel.to[1] - travel.from[1]) * eased;
        mesh.position.y = 15 + Math.sin(progress * Math.PI) * 8;
        mesh.rotation.y = Math.atan2(travel.to[0] - travel.from[0], travel.to[1] - travel.from[1]);
        if (progress >= 1) { mesh.userData.travel = null; mesh.position.y = 15; }
      } else {
        mesh.position.y = 15 + Math.sin(now * 0.003 + mesh.userData.phase) * 1.2;
        mesh.rotation.y += 0.002;
      }
      mesh.traverse((child) => {
        if (child.userData?.wheels) child.userData.wheels.forEach((wheel) => { wheel.rotation.z += 0.04; });
        if (child.userData?.isAircraft) child.position.y = 35 + Math.sin(now * 0.004 + mesh.userData.phase) * 4;
      });
    });
    for (let index = effects.length - 1; index >= 0; index -= 1) {
      const effect = effects[index];
      const progress = (now - effect.born) / effect.life;
      if (progress >= 1) { effectGroup.remove(effect.mesh); effects.splice(index, 1); continue; }
      if (!effect.light) { effect.mesh.scale.setScalar(1 + progress * 3); effect.mesh.material.opacity = 1 - progress; }
      else effect.mesh.intensity = 8 * (1 - progress);
    }
    cameraPosition();
    renderer.render(scene, camera);
  }

  function resize() {
    if (!renderer || !host) return;
    const rect = host.getBoundingClientRect();
    renderer.setSize(rect.width, rect.height, false);
    camera.aspect = Math.max(1, rect.width) / Math.max(1, rect.height);
    camera.updateProjectionMatrix();
  }

  function pointerDown(event) { dragging = true; lastPointer = { x: event.clientX, y: event.clientY }; }
  function pointerMove(event) { if (!dragging || !lastPointer) return; yaw += (event.clientX - lastPointer.x) * 0.006; pitch = Math.max(0.45, Math.min(1.35, pitch + (event.clientY - lastPointer.y) * 0.004)); lastPointer = { x: event.clientX, y: event.clientY }; }
  function pointerUp() { dragging = false; lastPointer = null; }
  function wheel(event) { distance = Math.max(430, Math.min(980, distance + event.deltaY * 0.45)); }

  function click(event) {
    if (!renderer) return;
    const rect = renderer.domElement.getBoundingClientRect();
    const pointer = new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([...armyMeshes.values(), ...[...stateMeshes.values()].map((item) => item.mesh)], true);
    const hit = hits[0]?.object;
    if (!hit) return;
    let node = hit;
    while (node && !node.userData?.kind) node = node.parent;
    if (node?.userData.kind === "army") callbacks.onArmy?.(node.userData.id);
    if (node?.userData.kind === "state") callbacks.onState?.(node.userData.id);
  }

  function init(options) {
    if (!window.THREE || !options?.host || !options.geojson) return false;
    host = options.host; geojson = options.geojson; game = options.game; callbacks = options.callbacks || {};
    settings = { ...settings, ...(options.settings || {}) };
    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x081411);
    scene.fog = new THREE.Fog(0x081411, 560, 1100);
    camera = new THREE.PerspectiveCamera(45, 1, 1, 1800);
    renderer = new THREE.WebGLRenderer({ antialias: settings.quality !== "low", alpha: false });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, settings.quality === "high" ? 2 : 1.35));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if ("outputColorSpace" in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.replaceChildren(renderer.domElement);
    root = new THREE.Group(); mapGroup = new THREE.Group(); unitGroup = new THREE.Group(); effectGroup = new THREE.Group(); root.add(mapGroup, unitGroup, effectGroup); scene.add(root);
    mapBox = bounds();
    geojson.features.forEach((feature) => { const id = options.featureStateId(feature); if (id) makeState(feature, id, mapBox); });
    game.armies?.forEach((army) => makeUnit(army));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(1350, 1050), new THREE.MeshStandardMaterial({ color: 0x0d241b, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -8; ground.receiveShadow = true; scene.add(ground);
    const grid = new THREE.GridHelper(1100, 22, 0x214234, 0x142c22); grid.position.y = -6; scene.add(grid);
    scene.add(new THREE.HemisphereLight(0xa6cdbb, 0x06100c, 1.6));
    const sun = new THREE.DirectionalLight(0xffe4ae, 2.4); sun.position.set(-280, 520, 180); sun.castShadow = true; scene.add(sun);
    renderer.domElement.addEventListener("pointerdown", pointerDown); renderer.domElement.addEventListener("pointermove", pointerMove); window.addEventListener("pointerup", pointerUp); renderer.domElement.addEventListener("wheel", wheel, { passive: true }); renderer.domElement.addEventListener("click", click);
    window.addEventListener("resize", resize); resize(); animate(); refresh(); return true;
  }

  window.Game3D = {
    init,
    setGame(nextGame) { game = nextGame; refresh(); },
    setSettings(nextSettings) { settings = { ...settings, ...nextSettings }; },
    isReady() { return Boolean(renderer); }
  };
})();
