const SAVE_KEY = "sudan-strategy-save-v4";
const CLIENT_ID_KEY = "sudan-strategy-client-id";
const API_BASE = (window.SUDAN_STRATEGY_CONFIG?.apiBase || "").replace(/\/$/, "");
const TIME = { supplySeconds: 60, movementMinSeconds: 8, movementMaxSeconds: 20, production: { infantry: 15, armor: 28, artillery: 24, air: 35 } };
const GEO_ID_TO_STATE = { SDGZ:"gezira", SDNB:"blue-nile", SDDC:"central-darfur", SDDE:"east-darfur", SDGD:"gedaref", SDKA:"kassala", SDKH:"khartoum", SDDN:"north-darfur", SDKN:"north-kordofan", SDNO:"northern", SDRS:"red-sea", SDNR:"river-nile", SDSI:"sennar", SDDS:"south-darfur", SDKS:"south-kordofan", SDDW:"west-darfur", SDGK:"west-kordofan", SDNW:"white-nile" };
const SVG_NS = "http://www.w3.org/2000/svg";
let catalog = { states: [], factions: [], scenario: null };
let rules = { units: {}, neighbors: {} };
let geojson = null;
let projection = null;
let game = null;
let toastTimer;
let clockTimer;
let sessionStarted = false;
let sceneStarted = false;
let settings = JSON.parse(localStorage.getItem("sudan-strategy-settings") || "{\"rotate\":true,\"quality\":\"balanced\",\"speed\":1}");

const $ = (id) => document.getElementById(id);
const stateById = (id) => catalog.states.find((item) => item.id === id);
const factionById = (id) => catalog.factions.find((item) => item.id === id);
const playerFaction = () => game?.factionId || "civic-coalition";
const gameNow = () => game?.clock?.now ?? Date.now();
function syncGameClock() {
  if (!game?.clock || !sessionStarted) return;
  const realNow = Date.now();
  const elapsed = Math.max(0, Math.min(2000, realNow - (game.clock.lastRealAt || realNow)));
  game.clock.now += elapsed * (Number(game.clock.speed) || 1);
  game.clock.lastRealAt = realNow;
}
function scheduleSeconds(seconds) { return gameNow() + seconds * 1000; }
const notify = (message) => {
  const box = $("toast");
  box.textContent = message;
  box.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("show"), 2800);
  $("saveStatus").textContent = message;
};

function clientId() {
  let id = localStorage.getItem(CLIENT_ID_KEY);
  if (!id) {
    id = `client-${crypto.randomUUID?.() || Date.now()}`;
    localStorage.setItem(CLIENT_ID_KEY, id);
  }
  return id;
}

function initialArmies() {
  return [
    { id: "army-player-1", name: "الجيش الأول", owner: "player", factionId: "civic-coalition", stateId: "khartoum", morale: 78, units: { infantry: 3, armor: 1, artillery: 0, air: 0 } },
    { id: "army-ai-east", name: "قوة الشرق", owner: "ai", factionId: "regional-council", stateId: "south-kordofan", morale: 72, units: { infantry: 4, armor: 1, artillery: 1, air: 0 } },
    { id: "army-ai-west", name: "قوة الغرب", owner: "ai", factionId: "community-network", stateId: "west-darfur", morale: 68, units: { infantry: 5, armor: 0, artillery: 1, air: 0 } },
    { id: "army-ai-coast", name: "قوة الساحل", owner: "ai", factionId: "transitional-institutions", stateId: "red-sea", morale: 75, units: { infantry: 3, armor: 1, artillery: 0, air: 1 } }
  ];
}

function newGame() {
  const now = Date.now();
  return {
    id: clientId(), scenarioId: "sandbox-2026", factionId: "civic-coalition", selectedState: "khartoum", selectedArmyId: "army-player-1", turn: 0,
    resources: { manpower: 30, industry: 100 },
    control: { khartoum: "civic-coalition", "south-kordofan": "regional-council", "west-darfur": "community-network", "red-sea": "transitional-institutions" },
    armies: initialArmies(), history: [{ type: "system", text: "بدأت غرفة القيادة عملياتها.", at: new Date().toISOString() }], buildQueue: [], lastSavedAt: null, nextSupplyAt: now + TIME.supplySeconds * 1000, clock: { now, speed: Number(settings.speed) || 1, lastRealAt: now }
  };
}

function mergeGame(source) {
  const base = newGame();
  const clock = { ...base.clock, ...(source.clock || {}) };
  clock.now = Number(clock.now) || Date.now();
  clock.speed = [1, 2, 4].includes(Number(clock.speed)) ? Number(clock.speed) : 1;
  clock.lastRealAt = Date.now();
  return {
    ...base, ...source, id: game?.id || source.id || clientId(),
    resources: { ...base.resources, ...(source.resources || {}) },
    armies: Array.isArray(source.armies) ? source.armies : base.armies,
    control: { ...base.control, ...(source.control || {}) },
    history: Array.isArray(source.history) ? source.history : [],
    buildQueue: Array.isArray(source.buildQueue) ? source.buildQueue : [],
    nextSupplyAt: Number(source.nextSupplyAt) > clock.now ? Number(source.nextSupplyAt) : clock.now + TIME.supplySeconds * 1000,
    clock
  };
}

async function getJson(path, fallback) {
  try {
    const response = await fetch(path);
    if (!response.ok) throw Error(path);
    return await response.json();
  } catch (error) {
    console.warn(error);
    return fallback;
  }
}

async function loadCatalog() {
  try {
    const response = await fetch(`${API_BASE}/api/catalog`, { headers: { accept: "application/json" } });
    if (!response.ok) throw Error("catalog");
    return await response.json();
  } catch {
    return getJson("./data/catalog.json", { states: [], factions: [], scenario: null });
  }
}

async function init() {
  bindEvents();
  [catalog, rules, geojson] = await Promise.all([
    loadCatalog(),
    getJson("./data/army-rules.json", rules),
    getJson("./data/sudan-states.geojson", null)
  ]);
  game = newGame();
  try {
    const saved = localStorage.getItem(SAVE_KEY);
    if (saved) game = mergeGame(JSON.parse(saved));
  } catch (error) {
    console.warn(error);
  }
  if (API_BASE) await loadRemote();
  render();
  startClock();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  $("saveStatus").textContent = "جاهز — اضغط على الخريطة للعب";
  showStartScreen();
}

async function loadRemote() {
  try {
    const response = await fetch(`${API_BASE}/api/saves/${encodeURIComponent(game.id)}`);
    if (response.ok) {
      const remote = await response.json();
      if (remote.gameState) game = mergeGame(remote.gameState);
    }
  } catch (error) {
    console.warn(error);
  }
}

function bindEvents() {
  const on = (id, event, handler) => $(id)?.addEventListener(event, handler);
  on("saveBtn", "click", () => { save(); notify("تم الحفظ"); });
  on("resetBtn", "click", resetGame);
  document.querySelectorAll(".unit-option").forEach((button) => button.addEventListener("click", () => recruit(button.dataset.unit)));
  on("unitDialog", "click", (event) => { if (event.target === $("unitDialog")) $("unitDialog").close(); });
  on("continueBtn", "click", () => beginSession(false));
  on("newGameBtn", "click", () => beginSession(true));
  on("menuBtn", "click", showStartScreen);
  on("settingsBtn", "click", openSettings);
  on("applySettingsBtn", "click", applySettings);
}

function showStartScreen() {
  if (!game) return;
  if (sessionStarted) save();
  sessionStarted = false;
  $("startScreen").hidden = false;
  $("gameApp").hidden = true;
  $("continueBtn").disabled = !localStorage.getItem(SAVE_KEY);
  $("continueBtn").textContent = localStorage.getItem(SAVE_KEY) ? "استمرار اللعبة" : "لا يوجد حفظ — ابدأ لعبة جديدة";
}

function beginSession(reset) {
  if (reset) {
    localStorage.removeItem(SAVE_KEY);
    game = newGame();
    save();
  }
  sessionStarted = true;
  $("startScreen").hidden = true;
  $("gameApp").hidden = false;
  sceneStarted = false;
  $("threeViewport").hidden = true;
  $("threeViewport").replaceChildren();
  $("mapSvg").classList.add("fallback-visible");
  render();
}

function selectArmy(id) {
  const army = game.armies.find((item) => item.id === id);
  if (!army) return;
  game.selectedArmyId = id;
  game.selectedState = army.stateId;
  render();
}

function openSettings() {
  $("rotateSetting").checked = settings.rotate !== false;
  $("qualitySetting").value = settings.quality || "balanced";
  $("timeSpeedSetting").value = String(game?.clock?.speed || settings.speed || 1);
  $("settingsDialog").showModal();
}

function applySettings() {
  settings = { rotate: $("rotateSetting").checked, quality: $("qualitySetting").value, speed: Number($("timeSpeedSetting").value) || 1 };
  localStorage.setItem("sudan-strategy-settings", JSON.stringify(settings));
  if (game?.clock) game.clock.speed = settings.speed;
  window.Game3D?.setSettings(settings);
  $("settingsDialog").close();
  notify("تم تطبيق الإعدادات");
}

function startClock() {
  clearInterval(clockTimer);
  clockTimer = setInterval(() => {
    if (!game) return;
    syncGameClock();
    const arrived = processMovements();
    const produced = processProduction();
    let supplied = false;
    while (gameNow() >= game.nextSupplyAt) { supplyTick(); supplied = true; }
    renderClock();
    if (arrived || produced || supplied || game.armies.some((army) => army.movement)) render();
  }, 1000);
  renderClock();
}

function renderClock() {
  if (!game) return;
  const remaining = Math.max(0, game.nextSupplyAt - gameNow());
  const seconds = Math.ceil(remaining / 1000);
  const mm = String(Math.floor(seconds / 60)).padStart(2, "0");
  const ss = String(seconds % 60).padStart(2, "0");
  $("incomeClock").textContent = `الإمدادات خلال ${mm}:${ss} · ${game.clock?.speed || 1}×`;
}

function isMoving(army) { return Boolean(army?.movement && army.movement.arrivalAt > gameNow()); }
function movementSeconds(fromId, toId) {
  const feature = (id) => geojson?.features.find((item) => featureStateId(item) === id);
  const from = feature(fromId), to = feature(toId);
  if (!from || !to || !projection) return 10;
  const a = centerFor(from), b = centerFor(to);
  return Math.max(TIME.movementMinSeconds, Math.min(TIME.movementMaxSeconds, Math.round(7 + Math.hypot(a[0] - b[0], a[1] - b[1]) / 45)));
}
function movementProgress(army, now = gameNow()) {
  if (!army?.movement) return 1;
  return Math.max(0, Math.min(1, (now - army.movement.startedAt) / (army.movement.arrivalAt - army.movement.startedAt)));
}

function processMovements() {
  let arrived = false;
  const now = gameNow();
  game.armies.slice().forEach((army) => {
    if (!army.movement || army.movement.arrivalAt > now) return;
    const movement = army.movement;
    delete army.movement;
    if (movement.kind === "attack" && army.owner === "player") resolveAttack(army, movement.to);
    else if (movement.kind === "attack" && army.owner === "ai") {
      const defender = armyAt(movement.to, "player");
      if (defender) {
        resolveEnemyBattle(army, defender);
        if (!totalUnits(defender)) {
          army.stateId = movement.to;
          game.control[movement.to] = army.factionId;
        }
      }
    } else {
      army.stateId = movement.to;
      game.control[movement.to] = army.factionId;
      logEvent(`${army.name} وصل إلى ${stateById(movement.to)?.name || movement.to}`, "movement");
      notify(`${army.name} وصل إلى ${stateById(movement.to)?.name || movement.to}`);
    }
    arrived = true;
  });
  if (arrived) save();
  return arrived;
}

function stateIncome(stateId) {
  const bonus = stateId === "khartoum" ? 1 : 0;
  return { manpower: 2 + bonus, industry: 4 + bonus * 2 };
}

function playerControlledStates() {
  return Object.entries(game.control).filter(([, faction]) => faction === playerFaction()).map(([stateId]) => stateId);
}

function supplyTick() {
  if (!game) return;
  const ownedStates = playerControlledStates();
  const income = ownedStates.reduce((total, stateId) => {
    const amount = stateIncome(stateId);
    total.manpower += amount.manpower;
    total.industry += amount.industry;
    return total;
  }, { manpower: 0, industry: 0 });
  game.resources.manpower += income.manpower;
  game.resources.industry += income.industry;
  const aiReport = moveEnemyArmies();
  game.nextSupplyAt = scheduleSeconds(TIME.supplySeconds);
  game.turn += 1;
  logEvent(`وصلت إمدادات ${ownedStates.length} ولاية — العدو حرّك ${aiReport.moved} جيش`, "minute");
  game.history.push({ type: "minute", ownedStates: ownedStates.length, income, aiReport, at: new Date().toISOString() });
  save();
  render();
  notify(`إمدادات +${income.manpower} أفراد و+${income.industry} صناعة — العدو تحرك ${aiReport.moved} جيش`);
}

function logEvent(text, type = "system") {
  game.history.push({ type, text, at: new Date().toISOString() });
  game.history = game.history.slice(-12);
}

function productionSeconds(type) {
  return TIME.production[type] || 20;
}

function processProduction() {
  if (!game?.buildQueue?.length) return false;
  const now = gameNow();
  const ready = game.buildQueue.filter((item) => item.readyAt <= now);
  if (!ready.length) return false;
  ready.forEach((item) => {
    const army = game.armies.find((candidate) => candidate.id === item.armyId);
    if (!army) return;
    army.units[item.unitType] = (army.units[item.unitType] || 0) + 1;
    army.morale = Math.min(100, army.morale + 2);
    logEvent(`${rules.units[item.unitType]?.label || item.unitType} جاهزة في ${army.name}`, "production");
  });
  game.buildQueue = game.buildQueue.filter((item) => item.readyAt > now);
  save();
  notify("اكتمل إنتاج وحدة جديدة");
  return true;
}

function moveEnemyArmies() {
  let moved = 0;
  let fights = 0;
  game.armies.filter((army) => army.owner === "ai").forEach((enemy) => {
    if (isMoving(enemy)) return;
    const neighbors = rules.neighbors[enemy.stateId] || [];
    const playerTargets = neighbors.filter((stateId) => game.armies.some((army) => army.owner === "player" && army.stateId === stateId));
    const ownedTargets = neighbors.filter((stateId) => game.control[stateId] === playerFaction());
    const target = playerTargets[0] || ownedTargets[Math.floor(Math.random() * ownedTargets.length)] || neighbors[Math.floor(Math.random() * neighbors.length)];
    if (!target) return;
    const defender = armyAt(target, "player");
    const seconds = movementSeconds(enemy.stateId, target);
    const startedAt = gameNow();
    if (defender) {
      fights += 1;
      enemy.movement = { from: enemy.stateId, to: target, kind: "attack", startedAt, arrivalAt: startedAt + seconds * 1000, defenderId: defender.id };
      return;
    }
    enemy.movement = { from: enemy.stateId, to: target, kind: "move", startedAt, arrivalAt: startedAt + seconds * 1000 };
    moved += 1;
  });
  return { moved, fights };
}

function resolveEnemyBattle(enemy, defender) {
  if (power(enemy) * (0.9 + Math.random() * 0.2) > power(defender) * (0.9 + Math.random() * 0.2)) {
    reduceArmy(defender, Math.max(1, Math.ceil(power(defender) * 0.2)));
    defender.morale = Math.max(0, defender.morale - 12);
    if (!totalUnits(defender)) defender.units.infantry = 1;
    notify("تحرك العدو وهاجم جيشًا تابعًا لك");
  } else {
    reduceArmy(enemy, Math.max(1, Math.ceil(power(enemy) * 0.2)));
    enemy.morale = Math.max(0, enemy.morale - 10);
  }
}

function calculateProjection() {
  const points = [];
  const visit = (coords) => Array.isArray(coords[0]) ? coords.forEach(visit) : points.push(coords);
  geojson.features.forEach((feature) => visit(feature.geometry.coordinates));
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return { project: ([x, y]) => [24 + ((x - minX) / (maxX - minX)) * 852, 24 + ((maxY - y) / (maxY - minY)) * 652] };
}

function featureStateId(feature) { return GEO_ID_TO_STATE[feature.properties?.id]; }
function pathFor(rings) { return rings.map((ring) => `${ring.map((point, index) => `${index ? "L" : "M"}${projection.project(point).map((number) => number.toFixed(1)).join(" ")}`).join(" ")}Z`).join(" "); }
function centerFor(feature) { const ring = feature.geometry.coordinates[0]; const center = ring.reduce((total, point) => [total[0] + point[0], total[1] + point[1]], [0, 0]); return projection.project([center[0] / ring.length, center[1] / ring.length]); }
function svgEl(tag, attrs) { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value)); return node; }
function armyAt(stateId, owner) { return game.armies.find((army) => army.stateId === stateId && (owner ? army.owner === owner : true)); }
function totalUnits(army) { return Object.values(army.units || {}).reduce((sum, count) => sum + count, 0); }
function power(army) { return Object.entries(army.units).reduce((sum, [type, count]) => sum + count * (rules.units[type]?.strength || 1), 0) * (0.7 + (army.morale || 70) / 100 * 0.3); }
function reduceArmy(army, loss) { for (const type of ["air", "armor", "artillery", "infantry"]) while (loss > 0 && army.units[type] > 0) { army.units[type] -= 1; loss -= rules.units[type]?.strength || 1; } }
function weaponIcon(army) {
  if (army.units?.air) return "✈";
  if (army.units?.armor) return "▰";
  if (army.units?.artillery) return "◉";
  return "♟";
}
function weaponLabel(army) {
  if (army.units?.air) return "دعم جوي";
  if (army.units?.armor) return "مدرعات";
  if (army.units?.artillery) return "مدفعية";
  return "مشاة";
}
function weaponGraphic(army) {
  const ink = army.owner === "player" ? "#14221b" : "#fff1e9";
  const icon = svgEl("g", { class: "weapon-icon", fill: ink, stroke: ink });
  if (army.units?.air) {
    icon.append(svgEl("path", { d: "M-13 2L-2 0 2-12 5-12 5-1 14 2 14 5 5 5 5 13 2 13-2 5-13 5Z", stroke: "none" }));
  } else if (army.units?.armor) {
    icon.append(svgEl("rect", { x: -13, y: 1, width: 26, height: 9, rx: 2, stroke: "none" }), svgEl("path", { d: "M-7 1L-3-6H6L11 1Z", stroke: "none" }), svgEl("rect", { x: 4, y: -8, width: 13, height: 2, rx: 1, stroke: "none" }), svgEl("circle", { cx: -7, cy: 12, r: 3, stroke: "none" }), svgEl("circle", { cx: 7, cy: 12, r: 3, stroke: "none" }));
  } else if (army.units?.artillery) {
    icon.append(svgEl("circle", { cx: -5, cy: 7, r: 6, stroke: "none" }), svgEl("path", { d: "M-4 5L13-8 15-5 0 9Z", stroke: "none" }), svgEl("circle", { cx: 4, cy: 10, r: 3, stroke: "none" }));
  } else {
    icon.append(svgEl("circle", { cx: 0, cy: -8, r: 4, stroke: "none" }), svgEl("path", { d: "M-5-3L5-3 8 10 3 10 2 3 1 15-4 15-3 3-8 10-11 8Z", stroke: "none" }));
  }
  return icon;
}
function armyPoint(army, now = gameNow()) {
  const origin = geojson.features.find((feature) => featureStateId(feature) === army.stateId);
  if (!origin) return [0, 0];
  const from = centerFor(origin);
  if (!army.movement) return from;
  const targetFeature = geojson.features.find((feature) => featureStateId(feature) === army.movement.to);
  if (!targetFeature) return from;
  const to = centerFor(targetFeature);
  const progress = movementProgress(army, now);
  const eased = progress < 0.5 ? 2 * progress * progress : 1 - Math.pow(-2 * progress + 2, 2) / 2;
  return [from[0] + (to[0] - from[0]) * eased, from[1] + (to[1] - from[1]) * eased];
}

function renderMap() {
  const loading = $("mapLoading");
  if (!geojson) { loading.textContent = "تعذر تحميل الخريطة"; return; }
  loading.hidden = true;
  projection = calculateProjection();
  const svg = $("mapSvg");
  svg.replaceChildren();
  geojson.features.forEach((feature) => {
    const id = featureStateId(feature);
    if (!id) return;
    const selected = game.selectedState === id;
    const selectedArmy = game.armies.find((army) => army.id === game.selectedArmyId);
    const destination = selectedArmy && id !== selectedArmy.stateId && game.selectedState === id;
    const movable = selectedArmy?.owner === "player" && id !== selectedArmy.stateId && (rules.neighbors[selectedArmy.stateId] || []).includes(id);
    const path = svgEl("path", { d: pathFor(feature.geometry.coordinates), class: `state-shape${selected ? " selected" : ""}${destination ? " destination" : ""}${movable ? " movable" : ""}`, fill: stateFill(id), "data-state-id": id });
    path.addEventListener("click", () => selectState(id));
    svg.appendChild(path);
    const [x, y] = centerFor(feature);
    const text = svgEl("text", { x, y, class: "map-label", "text-anchor": "middle" });
    text.textContent = stateById(id)?.name || id;
    text.addEventListener("click", () => selectState(id));
    svg.appendChild(text);
  });
  const now = gameNow();
  game.armies.forEach((army) => {
    const [x, y] = armyPoint(army, now);
    if (army.movement) {
      const fromFeature = geojson.features.find((feature) => featureStateId(feature) === army.movement.from);
      const toFeature = geojson.features.find((feature) => featureStateId(feature) === army.movement.to);
      if (fromFeature && toFeature) {
        const from = centerFor(fromFeature), to = centerFor(toFeature);
        const route = svgEl("path", { d: `M${from[0]} ${from[1] - 22} Q${(from[0] + to[0]) / 2} ${(from[1] + to[1]) / 2 - 70} ${to[0]} ${to[1] - 22}`, class: `movement-route ${army.owner}` });
        svg.appendChild(route);
      }
    }
    const group = svgEl("g", { class: `army-marker ${army.owner}${army.id === game.selectedArmyId ? " selected" : ""}${army.movement ? " moving" : ""}`, transform: `translate(${x},${y - 22})`, "data-army-id": army.id });
    group.append(svgEl("circle", { r: 17 }), weaponGraphic(army), svgEl("text", { x: 24, y: 4, class: "army-count" }));
    group.querySelector(".army-count").textContent = totalUnits(army);
    const title = svgEl("title", {});
    title.textContent = army.movement ? `${army.name} — ${weaponLabel(army)} — في الطريق` : `${army.name} — ${weaponLabel(army)} — ${totalUnits(army)} وحدات`;
    group.appendChild(title);
    group.addEventListener("click", (event) => { event.stopPropagation(); game.selectedArmyId = army.id; game.selectedState = army.movement?.to || army.stateId; render(); });
    svg.appendChild(group);
  });
}

function stateFill(id) {
  if (game.control[id] === playerFaction()) return "#4f9275";
  if (armyAt(id, "ai")) return factionById(armyAt(id, "ai").factionId)?.color || "#9d5e58";
  return "#294a3d";
}

function selectState(id) {
  const playerArmy = armyAt(id, "player");
  const selectedArmy = game.armies.find((army) => army.id === game.selectedArmyId);
  if (playerArmy) {
    game.selectedArmyId = playerArmy.id;
    game.selectedState = id;
  } else if (selectedArmy?.owner === "player" && (rules.neighbors[selectedArmy.stateId] || []).includes(id)) {
    game.selectedState = id;
  } else {
    game.selectedArmyId = null;
    game.selectedState = id;
  }
  render();
}

function render() {
  renderMap();
  renderResources();
  renderSelection();
  renderActions();
  renderArmies();
  renderCommandPanel();
  renderClock();
  renderHint();
  $("turnLabel").textContent = `اليوم ${game.turn + 1}`;
  window.Game3D?.setGame(game);
}

function renderCommandPanel() {
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  const state = army ? stateById(army.stateId) : stateById(game.selectedState);
  $("intelPanel").innerHTML = army
    ? `<div class="intel-row"><span>الوحدة</span><b>${army.name}</b></div><div class="intel-row"><span>الموقع</span><b>${state?.name || "غير معروف"}</b></div><div class="intel-row"><span>القوة</span><b>${Math.round(power(army))}</b></div><div class="intel-row"><span>المعنويات</span><b>${army.morale}%</b></div><div class="unit-line">${unitSummary(army)}</div>`
    : `<div class="empty-panel">اختر جيشًا من الخريطة لعرض معلوماته وأوامره.</div>`;
  const queue = game.buildQueue || [];
  $("queueCount").textContent = queue.length;
  $("buildQueue").innerHTML = queue.length ? queue.map((item) => {
    const armyTarget = game.armies.find((armyItem) => armyItem.id === item.armyId);
    const left = Math.max(0, Math.ceil((item.readyAt - gameNow()) / 1000));
    return `<div class="queue-item"><span class="queue-icon">＋</span><div><b>${rules.units[item.unitType]?.label || item.unitType}</b><small>${armyTarget?.name || "جيش"} · ${left} ثانية</small></div></div>`;
  }).join("") : `<span class="empty-panel">لا توجد وحدات قيد التجهيز</span>`;
  const events = (game.history || []).slice(-5).reverse();
  $("eventLog").innerHTML = events.length ? events.map((event) => `<div class="event-item"><i class="event-dot ${event.type || "system"}"></i><span>${event.text || "تحديث استراتيجي"}</span></div>`).join("") : `<span class="empty-panel">لا توجد أحداث بعد</span>`;
}

function renderHint() {
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  $("gameHint").textContent = isMoving(army)
    ? `${army.name} في الطريق إلى ${stateById(army.movement.to)?.name || "الوجهة"}. الوصول خلال ${Math.max(0, Math.ceil((army.movement.arrivalAt - gameNow()) / 1000))} ثانية.`
    : army?.owner === "player"
    ? `تم اختيار ${army.name}. الولايات المضيئة هي الوجهات المتاحة؛ اضغط واحدة منها ثم اضغط تحرك أو هجوم.`
    : "اضغط على راية جيشك أو على جيش من الشريط، ثم اختر ولاية مجاورة مضيئة للتحرك أو الاشتباك.";
}

function renderResources() {
  const resources = game.resources;
  $("resourceBar").innerHTML = `<span class="resource-pill"><b>${resources.manpower}</b> أفراد</span><span class="resource-pill"><b>${resources.industry}</b> صناعة</span>`;
}

function renderSelection() {
  const card = $("selectionCard");
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  const state = stateById(game.selectedState);
  if (army) {
    const destination = army.movement ? ` → ${stateById(army.movement.to)?.name || army.movement.to}` : (state && state.id !== army.stateId ? ` ← ${state.name}` : "");
    const eta = army.movement ? ` · في الطريق — ${Math.max(0, Math.ceil((army.movement.arrivalAt - gameNow()) / 1000))}ث للوصول` : "";
    card.innerHTML = `<div class="selection-main"><span class="selection-icon ${army.owner === "ai" ? "enemy" : ""}">${weaponIcon(army)}</span><div><strong>${army.name}</strong><small>${stateById(army.stateId)?.name} · ${unitSummary(army)} · معنويات ${army.morale}%${destination}${eta}</small></div></div><button class="selection-clear" data-clear>إلغاء التحديد</button>`;
    card.querySelector("[data-clear]").onclick = () => { game.selectedArmyId = null; render(); };
    return;
  }
  if (state) {
    const troops = game.armies.filter((item) => item.stateId === state.id);
    card.innerHTML = `<div class="selection-main"><span class="selection-icon">⌖</span><div><strong>${state.name}</strong><small>${troops.length ? `${troops.length} جيش في الولاية` : "لا يوجد جيش هنا"} · ${state.region} · إمداد +${stateIncome(state.id).manpower} أفراد و+${stateIncome(state.id).industry} صناعة/دقيقة</small></div></div>`;
  }
}

function unitSummary(army) { return Object.entries(army.units).filter(([, count]) => count).map(([type, count]) => `${rules.units[type]?.label || type} ${count}`).join(" · "); }
function actionButton(label, kind, handler) { const button = document.createElement("button"); button.className = `action-button ${kind || ""}`; button.textContent = label; button.onclick = handler; return button; }

function renderActions() {
  const dock = $("actionDock");
  dock.replaceChildren();
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  const destination = stateById(game.selectedState);
  if (army?.owner === "player") {
    if (isMoving(army)) {
      dock.append(actionButton(`في الطريق إلى ${stateById(army.movement.to)?.name || "الوجهة"}`, "ghost", () => notify(`متبقي ${Math.max(0, Math.ceil((army.movement.arrivalAt - gameNow()) / 1000))} ثانية للوصول`)));
      return;
    }
    const destinations = (rules.neighbors[army.stateId] || []).map((stateId) => stateById(stateId)).filter(Boolean);
    if (destinations.length) {
      const tray = document.createElement("div");
      tray.className = "destination-tray";
      const label = document.createElement("span");
      label.textContent = "وجهات";
      tray.append(label);
      destinations.forEach((state) => {
        const button = document.createElement("button");
        button.className = `destination-chip${game.selectedState === state.id ? " active" : ""}`;
        button.textContent = state.name;
        button.onclick = () => selectState(state.id);
        tray.append(button);
      });
      dock.append(tray);
    }
    const adjacent = (rules.neighbors[army.stateId] || []).includes(game.selectedState) && game.selectedState !== army.stateId;
    const enemy = armyAt(game.selectedState, "ai");
    if (adjacent && enemy) dock.append(actionButton(`هجوم على ${destination.name}`, "red", attack));
    else if (adjacent) dock.append(actionButton(`تحرك إلى ${destination.name}`, "gold", move));
    else {
      const hint = document.createElement("span");
      hint.className = "action-empty";
      hint.textContent = "اضغط على ولاية مجاورة لاختيار وجهة";
      dock.append(hint);
    }
    dock.append(actionButton("تجنيد", "", () => $("unitDialog").showModal()));
    return;
  }
  if (destination && !armyAt(destination.id, "ai")) dock.append(actionButton(`إنشاء جيش في ${destination.name}`, "gold", createArmy));
  else {
    const hint = document.createElement("span");
    hint.className = "action-empty";
    hint.textContent = destination ? "اختر راية جيشك من الخريطة" : "اختر جيشًا أو ولاية";
    dock.append(hint);
  }
}

function renderArmies() {
  const strip = $("armyStrip");
  strip.replaceChildren();
  game.armies.forEach((army) => {
    const button = document.createElement("button");
    button.className = `army-chip${army.id === game.selectedArmyId ? " active" : ""}`;
    const location = army.movement ? `في الطريق إلى ${stateById(army.movement.to)?.name || "الوجهة"}` : (stateById(army.stateId)?.name || "غير معروف");
    button.innerHTML = `<b>${weaponIcon(army)} ${army.name}</b><small>${location} · ${totalUnits(army)} وحدات</small>`;
    button.onclick = () => { game.selectedArmyId = army.id; game.selectedState = army.movement?.to || army.stateId; render(); };
    strip.append(button);
  });
}

function createArmy() {
  const stateId = game.selectedState;
  if (!stateId || armyAt(stateId, "ai")) return notify("اختر ولاية خالية");
  if (game.resources.manpower < 4 || game.resources.industry < 10) return notify("الموارد لا تكفي لإنشاء جيش");
  const id = `army-${Date.now()}`;
  game.resources.manpower -= 4;
  game.resources.industry -= 10;
  game.armies.push({ id, name: `جيش ${game.armies.filter((army) => army.owner === "player").length + 1}`, owner: "player", factionId: playerFaction(), stateId, morale: 70, units: { infantry: 1, armor: 0, artillery: 0, air: 0 } });
  game.control[stateId] = playerFaction();
  game.selectedArmyId = id;
  game.turn += 1;
  save();
  render();
  notify("تم إنشاء الجيش");
}

function move() {
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  const destination = game.selectedState;
  if (!army || !(rules.neighbors[army.stateId] || []).includes(destination)) return notify("اختر ولاية مجاورة");
  if (isMoving(army)) return notify("الجيش في الطريق بالفعل");
  if (armyAt(destination, "ai")) return notify("يوجد خصم هنا — اضغط الهجوم");
  const seconds = movementSeconds(army.stateId, destination);
  const startedAt = gameNow();
  army.movement = { from: army.stateId, to: destination, kind: "move", startedAt, arrivalAt: startedAt + seconds * 1000 };
  game.selectedState = destination;
  game.turn += 1;
  logEvent(`${army.name} بدأ التحرك إلى ${stateById(destination)?.name || destination} — الوصول خلال ${seconds}ث`, "movement");
  save();
  render();
  notify(`${army.name} في الطريق — الوصول خلال ${seconds} ثانية`);
}

function attack() {
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  const destination = game.selectedState;
  const defenders = game.armies.filter((item) => item.owner === "ai" && item.stateId === destination);
  if (!army || !defenders.length || !(rules.neighbors[army.stateId] || []).includes(destination)) return notify("اختر ولاية مجاورة فيها خصم");
  if (isMoving(army)) return notify("الجيش في الطريق بالفعل");
  const seconds = movementSeconds(army.stateId, destination);
  const startedAt = gameNow();
  army.movement = { from: army.stateId, to: destination, kind: "attack", startedAt, arrivalAt: startedAt + seconds * 1000 };
  game.turn += 1;
  logEvent(`${army.name} بدأ الهجوم على ${stateById(destination)?.name || destination} — الوصول خلال ${seconds}ث`, "battle");
  save();
  render();
  notify(`${army.name} يتقدم للهجوم — الاشتباك بعد ${seconds} ثانية`);
}

function resolveAttack(army, destination) {
  const defenders = game.armies.filter((item) => item.owner === "ai" && item.stateId === destination);
  if (!defenders.length) {
    army.stateId = destination;
    game.control[destination] = army.factionId;
    return;
  }
  const attackScore = power(army) * (0.95 + Math.random() * 0.2);
  const defenseScore = defenders.reduce((sum, item) => sum + power(item), 0) * (0.9 + Math.random() * 0.2);
  if (attackScore >= defenseScore) {
    game.armies = game.armies.filter((item) => !(item.owner === "ai" && item.stateId === destination));
    army.stateId = destination;
    army.morale = Math.max(0, army.morale - 8);
    game.control[destination] = army.factionId;
    logEvent(`${army.name} انتصر وسيطر على ${stateById(destination)?.name || destination}`, "battle");
    notify("انتصرت وسيطرت على الولاية");
  } else {
    army.morale = Math.max(0, army.morale - 14);
    reduceArmy(army, Math.max(1, Math.ceil(power(army) * 0.2)));
    logEvent(`${army.name} خسر الاشتباك قرب ${stateById(destination)?.name || destination}`, "battle");
    notify("خسر الجيش الاشتباك");
  }
  game.turn += 1;
  game.selectedState = army.stateId;
}

function recruit(type) {
  const army = game.armies.find((item) => item.id === game.selectedArmyId);
  const spec = rules.units[type];
  if (!army || army.owner !== "player" || !spec) return notify("اختر جيشك أولًا");
  if (game.resources.manpower < spec.cost.manpower || game.resources.industry < spec.cost.industry) return notify("الموارد لا تكفي");
  if ((game.buildQueue || []).filter((item) => item.armyId === army.id).length >= 3) return notify("طابور هذا الجيش ممتلئ");
  game.resources.manpower -= spec.cost.manpower;
  game.resources.industry -= spec.cost.industry;
  game.buildQueue ||= [];
  game.buildQueue.push({ armyId: army.id, unitType: type, readyAt: scheduleSeconds(productionSeconds(type)) });
  logEvent(`بدأ تجهيز ${spec.label} في ${army.name}`, "production");
  game.turn += 1;
  $("unitDialog").close();
  save();
  render();
  notify(`بدأ تجهيز ${spec.label} — راجع طابور الإنتاج`);
}

function save() {
  game.lastSavedAt = new Date().toISOString();
  localStorage.setItem(SAVE_KEY, JSON.stringify(game));
  if (API_BASE) fetch(`${API_BASE}/api/saves`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: game.id, scenarioId: game.scenarioId, selectedStateId: game.selectedState, factionId: game.factionId, gameState: game }) }).catch(() => {});
}

function resetGame() {
  localStorage.removeItem(SAVE_KEY);
  game = newGame();
  render();
  notify("بدأت لعبة جديدة");
}

init();
