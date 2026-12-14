(() => {
  const stateMeshes = new Map();
  const armyMeshes = new Map();
  let scene, camera, renderer, root, mapGroup, unitGroup, animationId;
  let host, geojson, game, callbacks = {};
  let yaw = 0.35, pitch = 0.88, distance = 520, dragging = false, lastPointer = null;
  let settings = { rotate: true, quality: "balanced" };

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
    const ring = feature.geometry.coordinates[0];
    const shape = new THREE.Shape();
    ring.forEach((point, index) => {
      const [x, z] = project(point, box);
      if (index === 0) shape.moveTo(x, z); else shape.lineTo(x, z);
    });
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 8, bevelEnabled: true, bevelSegments: 1, bevelSize: 1.5, bevelThickness: 1.5 });
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({ color: 0x234a3a, roughness: 0.78, metalness: 0.08, transparent: true, opacity: 0.95 });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData = { kind: "state", id };
    mesh.position.y = 3;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry), new THREE.LineBasicMaterial({ color: 0x7fae95, transparent: true, opacity: 0.48 })));
    mapGroup.add(mesh);
    stateMeshes.set(id, { mesh, center: center(feature, box) });
  }

  function makeUnit(army, box) {
    const item = stateMeshes.get(army.stateId);
    if (!item) return;
    const group = new THREE.Group();
    const color = army.owner === "player" ? 0xd4b46b : 0xc35f58;
    const base = new THREE.Mesh(new THREE.CylinderGeometry(12, 14, 4, 20), new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.2 }));
    const body = new THREE.Mesh(new THREE.CylinderGeometry(6, 8, 16, 12), new THREE.MeshStandardMaterial({ color: army.owner === "player" ? 0x5d9c7b : 0x8d403d, roughness: 0.6 }));
    body.position.y = 10;
    const flag = new THREE.Mesh(new THREE.BoxGeometry(1, 15, 1), new THREE.MeshBasicMaterial({ color: 0xf4e4b1 }));
    flag.position.set(8, 15, 0);
    group.add(base, body, flag);
    group.position.set(item.center[0], 15, item.center[1]);
    group.userData = { kind: "army", id: army.id };
    group.castShadow = true;
    unitGroup.add(group);
    armyMeshes.set(army.id, group);
  }

  function refresh() {
    if (!game || !stateMeshes.size) return;
    stateMeshes.forEach(({ mesh }, id) => {
      const controlled = game.control?.[id] === (game.factionId || "civic-coalition");
      const enemy = game.armies?.some((army) => army.owner === "ai" && army.stateId === id);
      mesh.material.color.setHex(controlled ? 0x477f66 : enemy ? 0x713d3b : 0x234a3a);
      mesh.position.y = game.selectedState === id ? 8 : 3;
    });
    armyMeshes.forEach((mesh, id) => {
      const army = game.armies?.find((item) => item.id === id);
      if (!army) { unitGroup.remove(mesh); armyMeshes.delete(id); return; }
      const item = stateMeshes.get(army.stateId);
      if (item) mesh.position.set(item.center[0], 15, item.center[1]);
      mesh.scale.setScalar(army.id === game.selectedArmyId ? 1.25 : 1);
    });
    game.armies?.forEach((army) => { if (!armyMeshes.has(army.id)) makeUnit(army, bounds()); });
  }

  function cameraPosition() {
    camera.position.set(Math.sin(yaw) * distance, Math.sin(pitch) * distance, Math.cos(yaw) * distance);
    camera.lookAt(0, 0, 0);
  }

  function animate() {
    animationId = requestAnimationFrame(animate);
    if (settings.rotate && !dragging) yaw += 0.0009;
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
    host.replaceChildren(renderer.domElement);
    root = new THREE.Group(); mapGroup = new THREE.Group(); unitGroup = new THREE.Group(); root.add(mapGroup, unitGroup); scene.add(root);
    const box = bounds();
    geojson.features.forEach((feature) => { const id = options.featureStateId(feature); if (id) makeState(feature, id, box); });
    game.armies?.forEach((army) => makeUnit(army, box));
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
