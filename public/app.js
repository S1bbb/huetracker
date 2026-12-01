import { MAX_LAPS, MAX_POINTS, buildLapTrack, project, routeDistance, routeLine, validRoute } from './route.js';
import { SlippyMap } from './slippy-map.js';
import { buildSplits } from './splits.js';

const $ = (id) => document.getElementById(id);
const demoCenter = [55.7151, 37.55975];
const demoBounds = [project([55.718, 37.555]), project([55.71235, 37.565])];
const storageKey = 'huetracker-v1';
const saved = readState();
const state = {
  route: saved.route ?? { points: makeDemo(), demo: true },
  laps: saved.laps ?? 5,
  history: saved.history ?? [],
  active: saved.active ?? null,
  result: null,
  track: null,
  highlighted: null,
  draft: null,
  position: null,
};
const overlay = $('route-overlay');
const numberFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const activityDateFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const lapColors = ['#6dcff6', '#7fa6ff', '#59ccbf', '#b6a2ff', '#a5e3ff', '#5b99d5'];
const trackUnits = 2 ** 29;
let drawnTrack;
let trackLayer;
let lapStrokes;
let trackOrigin;
let drawnLap;
let needsInitialFit = true;
const map = new SlippyMap($('map'), { tiles: $('tiles'), scale: $('map-scale') }, {
  center: demoCenter,
  localBounds: demoBounds,
  drawOverlay,
  onPoint: addPoint,
  onTileState: (status) => {
    if (status === 'failed') notifyMap('Подложка карты сейчас недоступна.');
  },
});

if (state.active) {
  state.route = state.active.route;
  state.laps = state.active.laps;
} else if (!location.hash && saved.resultId) {
  const run = state.history.find((item) => item.id === saved.resultId);
  if (run) window.history.replaceState(null, '', `#run/${run.id}`);
}

showView();
window.addEventListener('hashchange', showView);
setInterval(updateElapsed, 250);
document.addEventListener('visibilitychange', updateElapsed);

$('edit-route').addEventListener('click', () => {
  state.draft = [];
  refresh();
});
$('undo-point').addEventListener('click', () => {
  state.draft?.pop();
  refresh();
});
$('cancel-edit').addEventListener('click', () => {
  state.draft = null;
  refresh();
});
$('save-route').addEventListener('click', () => {
  if (!state.draft || !validRoute(state.draft)) return;
  state.route = { points: state.draft, demo: false };
  state.draft = null;
  saveState();
  refresh();
  fitRoute();
});
$('lap-minus').addEventListener('click', () => changeLaps(-1));
$('lap-plus').addEventListener('click', () => changeLaps(1));
$('run-action').addEventListener('click', actOnRun);
$('zoom-in').addEventListener('click', () => map.zoomBy(1));
$('zoom-out').addEventListener('click', () => map.zoomBy(-1));
$('fit-route').addEventListener('click', fitRoute);
$('locate-me').addEventListener('click', locateMe);
$('install').addEventListener('click', () => $('install-dialog').showModal());
if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) $('install').hidden = true;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});

function makeDemo() {
  const points = [];
  const orientation = Math.PI / 5;
  const metersPerDegree = 111195;
  const longitudeMeters = metersPerDegree * Math.cos(demoCenter[0] * Math.PI / 180);
  for (const [direction, offset] of [[1, -Math.PI / 2], [-1, Math.PI / 2]]) {
    for (let step = 0; step <= 20; step += 1) {
      const angle = offset + step * Math.PI / 20;
      const x = direction * 38 + 39.5 * Math.cos(angle);
      const y = 39.5 * Math.sin(angle);
      const east = x * Math.cos(orientation) - y * Math.sin(orientation);
      const north = x * Math.sin(orientation) + y * Math.cos(orientation);
      points.push([demoCenter[0] + north / metersPerDegree, demoCenter[1] + east / longitudeMeters]);
    }
  }
  return points;
}

function readState() {
  try { return JSON.parse(localStorage.getItem(storageKey)) ?? {}; }
  catch { return {}; }
}

function saveState() {
  const { route, laps, history, active } = state;
  try {
    localStorage.setItem(storageKey, JSON.stringify({ route, laps, history, active }));
    return true;
  } catch {
    return false;
  }
}

function showView() {
  const viewingHistory = location.hash === '#history';
  const runId = location.hash.startsWith('#run/') ? location.hash.slice(5) : null;
  const run = runId && !state.active && !state.draft ? state.history.find((item) => item.id === runId) ?? null : null;
  const activityChanged = run !== state.result;
  const viewChanged = activityChanged || $('tracker-view').hidden !== viewingHistory;
  if (activityChanged) {
    state.result = run;
    state.track = run ? buildLapTrack(run.route.points, run.laps) : null;
    state.highlighted = null;
    $('run-save-status').hidden = true;
  }
  $('history-view').hidden = !viewingHistory;
  $('tracker-view').hidden = viewingHistory;
  for (const link of document.querySelectorAll('[data-view]')) {
    if ((link.dataset.view === 'history') === (viewingHistory || Boolean(run))) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  refresh();
  if (!viewingHistory && (needsInitialFit || activityChanged)) fitRoute();
  needsInitialFit = viewingHistory;
  if (viewChanged) window.scrollTo(0, 0);
}

function openRun(run) {
  window.history.pushState(null, '', `#run/${run.id}`);
  showView();
}

function fitRoute() {
  const points = state.draft ?? state.route.points;
  const visible = state.track && !state.draft ? state.track.laps.flat() : points.map(project);
  map.fit(visible);
}

function addPoint(point) {
  if (!state.draft || state.draft.length >= MAX_POINTS) return;
  if (state.draft.length && state.draft.some(([lat, lon]) => Math.hypot(lat - point[0], lon - point[1]) < 0.000002)) return;
  state.draft.push(point);
  refresh();
}

function changeLaps(change) {
  if (state.active || state.draft || state.result) return;
  state.laps = Math.max(1, Math.min(MAX_LAPS, state.laps + change));
  saveState();
  refresh();
}

function actOnRun() {
  if (state.draft || state.result) return;
  if (state.active) {
    const ended = Date.now();
    const run = {
      ...state.active,
      id: `${ended}-${Math.random().toString(36).slice(2, 8)}`,
      ended,
      duration: Math.max(0, ended - state.active.started),
      distance: routeDistance(state.active.route.points) * state.active.laps,
    };
    state.active = null;
    state.history = [run, ...state.history].slice(0, 40);
    const savedResult = saveState();
    openRun(run);
    if (!savedResult) {
      const notice = $('run-save-status');
      notice.textContent = 'Хранилище недоступно. Пробежка видна до закрытия страницы.';
      notice.hidden = false;
    }
    return;
  }
  state.active = { started: Date.now(), route: state.route, laps: state.laps };
  saveState();
  refresh();
}

function distanceLabel(meters, shortLap = false) {
  if (meters >= 1000) return `${numberFormat.format(meters / 1000)} км`;
  if (shortLap && meters < 100) return `${numberFormat.format(Math.round(meters * 10) / 10)} м`;
  return `${Math.round(meters)} м`;
}

function lapUnit(laps) {
  if (laps % 100 >= 11 && laps % 100 <= 14) return 'кругов';
  if (laps % 10 === 1) return 'круг';
  return laps % 10 >= 2 && laps % 10 <= 4 ? 'круга' : 'кругов';
}

function durationLabel(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  const time = [Math.floor(seconds / 60) % 60, seconds % 60].map((part) => String(part).padStart(2, '0')).join(':');
  return seconds >= 3600 ? `${Math.floor(seconds / 3600)}:${time}` : time;
}

function paceLabel(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function updateElapsed() {
  const label = durationLabel(state.active ? Date.now() - state.active.started : 0);
  $('elapsed').textContent = label;
  $('mobile-elapsed').textContent = label;
}

function refresh() {
  const editing = state.draft !== null;
  const running = Boolean(state.active);
  const run = state.result;
  const finished = Boolean(run);
  const route = run?.route ?? state.route;
  $('tracker-view').classList.toggle('is-activity', finished);
  $('tracker-heading').hidden = finished;
  $('activity-heading').hidden = !finished;
  $('activity-summary').hidden = !finished;
  $('tracker-controls').hidden = finished;
  if (finished) {
    const time = $('activity-date');
    const started = new Date(run.started ?? run.ended);
    time.dateTime = started.toISOString();
    time.textContent = activityDateFormat.format(started);
  }
  $('map').classList.toggle('editing', editing);
  $('route-label').textContent = editing ? 'Настройка круга' : route.demo ? 'Лужники, Москва' : 'Свой маршрут';
  $('route-label').hidden = finished && !route.demo;
  const label = finished ? `${run.laps} ${lapUnit(run.laps)}` : editing ? 'Разметка круга' : running ? 'Пробежка идёт' : route.demo ? 'Демо-маршрут' : 'Маршрут готов';
  $('map-badge').textContent = label;
  $('map-badge').classList.toggle('is-running', running);
  $('edit-route').disabled = editing || running;
  $('edit-route').hidden = finished;
  $('locate-me').hidden = finished;
  $('edit-tools').hidden = !editing;
  $('map-legend').hidden = editing || finished;
  const draftSize = state.draft?.length ?? 0;
  $('undo-point').disabled = !draftSize;
  $('save-route').disabled = !editing || !validRoute(state.draft);
  $('fit-route').disabled = editing && !draftSize;
  $('edit-help').textContent = draftSize >= 3
    ? $('save-route').disabled ? 'Расставь точки так, чтобы получился замкнутый круг.' : 'Нажми «Готово», чтобы замкнуть круг.'
    : 'Нажимай на карту, чтобы поставить хотя бы три точки круга.';
  $('lap-count').textContent = state.laps;
  $('lap-unit').textContent = lapUnit(state.laps);
  $('lap-minus').disabled = running || editing || state.laps <= 1;
  $('lap-plus').disabled = running || editing || state.laps >= MAX_LAPS;
  $('distance').textContent = distanceLabel(routeDistance(state.route.points) * state.laps);
  const action = $('run-action');
  action.disabled = editing;
  $('run-actions').classList.toggle('is-running', running);
  action.querySelector('use').setAttribute('href', running ? '#stop' : '#play');
  action.querySelector('span').textContent = running ? 'Завершить пробежку' : 'Начать пробежку';
  $('run-note').textContent = running ? 'Таймер идёт. Нажми кнопку на финише.' : 'На финише круги появятся на карте.';
  if (editing) $('run-note').textContent = 'Сначала сохрани круг на карте.';
  updateElapsed();
  renderLapPicker();
  renderSplits();
  renderHistory();
  map.redraw();
}

function svgElement(name, attributes) {
  const element = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

function svgPath(mapView, points, classes) {
  const path = points.map((point) => mapView.toScreen(point).map((value) => value.toFixed(2)).join(',')).join('L');
  return svgElement('path', { d: `M${path}`, class: classes });
}

function routeColor(index) {
  return lapColors[index % lapColors.length];
}

function completedTrackLayer(mapView) {
  if (drawnTrack !== state.track) {
    drawnTrack = state.track;
    drawnLap = undefined;
    trackOrigin = drawnTrack.line[0];
    trackLayer = svgElement('g', { class: 'track-lines' });
    const worldView = {
      toScreen: ([x, y]) => [(x - trackOrigin[0]) * trackUnits, (y - trackOrigin[1]) * trackUnits],
    };
    trackLayer.append(svgPath(worldView, drawnTrack.line, 'track-outline'));
    lapStrokes = drawnTrack.laps.map((lap, index) => {
      const path = svgPath(worldView, lap, 'track-lap');
      path.setAttribute('stroke', routeColor(index));
      return path;
    });
    trackLayer.append(...lapStrokes);
  }
  const [x, y] = mapView.toScreen(trackOrigin);
  trackLayer.setAttribute('transform', `translate(${x} ${y}) scale(${mapView.scale / trackUnits})`);
  const selected = state.highlighted;
  if (selected !== drawnLap) {
    drawnLap = selected;
    trackLayer.classList.toggle('has-selection', selected !== null);
    for (const [index, path] of lapStrokes.entries()) path.classList.toggle('is-selected', index === selected);
    if (selected === null) trackLayer.append(...lapStrokes);
    else trackLayer.append(lapStrokes[selected]);
  }
  return trackLayer;
}

function drawOverlay(mapView) {
  const layers = [];
  const points = state.draft ?? (state.result?.route ?? state.route).points;
  const finished = Boolean(state.track && !state.draft);
  if (finished) {
    layers.push(completedTrackLayer(mapView));
  } else if (points.length > 1) {
    const route = (state.draft ? points : routeLine(points)).map(project);
    layers.push(svgPath(mapView, route, 'route-shadow'), svgPath(mapView, route, 'route-main'));
    if (state.draft && points.length >= 3) layers.push(svgPath(mapView, [route.at(-1), route[0]], 'route-preview'));
  }
  if (state.draft) {
    for (const point of points.slice(1)) {
      const [cx, cy] = mapView.toScreen(project(point));
      layers.push(svgElement('circle', { cx, cy, r: 4, class: 'waypoint' }));
    }
  }
  if (points.length) {
    const marker = finished && state.highlighted !== null ? state.track.laps[state.highlighted][0] : finished ? state.track.line[0] : project(points[0]);
    const [x, y] = mapView.toScreen(marker);
    const pin = svgElement('g', { transform: `translate(${x} ${y})` });
    pin.append(svgElement('circle', { r: 9.5, class: 'start-marker' }));
    pin.append(svgElement('path', { d: 'M-2.7 4V-4.1L3.8-2.1 -2.7 .4', class: 'start-flag' }));
    layers.push(pin);
  }
  if (state.position && !finished) {
    const [cx, cy] = mapView.toScreen(project(state.position));
    layers.push(svgElement('circle', { cx, cy, r: 13, class: 'location-halo' }), svgElement('circle', { cx, cy, r: 5, class: 'location-dot' }));
  }
  overlay.replaceChildren(...layers);
  $('zoom-in').disabled = mapView.zoom >= 22;
  $('zoom-out').disabled = mapView.zoom <= 3;
}

function renderLapPicker() {
  const picker = $('lap-picker');
  picker.hidden = !state.track || Boolean(state.draft);
  picker.replaceChildren();
  if (picker.hidden) return;
  if (state.result.laps > 1) addSelection('Все', null);
  for (let index = 0; index < state.result.laps; index += 1) addSelection(String(index + 1), index);

  function addSelection(label, index) {
    const button = document.createElement('button');
    button.className = 'text-button';
    button.type = 'button';
    button.textContent = label;
    button.dataset.lap = index === null ? '' : index;
    if (index !== null) button.prepend(lapSwatch(index));
    button.setAttribute('aria-pressed', String(index === state.highlighted));
    button.setAttribute('aria-label', index === null ? 'Показать все круги' : `Подсветить круг ${label}`);
    button.addEventListener('click', () => selectLap(index));
    picker.append(button);
  }
}

function lapSwatch(index) {
  const swatch = document.createElement('span');
  swatch.className = 'lap-swatch';
  swatch.style.backgroundColor = routeColor(index);
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

function selectLap(index, showMap = false) {
  state.highlighted = index;
  for (const button of document.querySelectorAll('#lap-picker button, #split-rows button')) {
    const selected = index === null ? button.dataset.lap === '' : button.dataset.lap === String(index);
    button.setAttribute('aria-pressed', String(selected));
    if (button.closest('tr')) button.closest('tr').classList.toggle('is-selected', selected);
  }
  for (const [lap, bar] of Array.from($('pace-bars').children).entries()) {
    bar.classList.toggle('is-muted', index !== null && lap !== index);
  }
  map.redraw();
  if (showMap) {
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    $('map-card').scrollIntoView({ behavior, block: 'nearest' });
  }
}

function renderSplits() {
  const card = $('splits-card');
  card.hidden = !state.result || state.draft !== null;
  if (card.hidden) return;
  const splits = buildSplits(state.result);
  const paces = splits.rows.map((row) => row.pace);
  const chartTop = 5 * Math.floor(Math.min(...paces) / 5) - 5;
  const chartBottom = 5 * Math.ceil(Math.max(...paces) / 5) + 5;
  $('pace-chart-top').textContent = paceLabel(chartTop);
  $('pace-chart-bottom').textContent = paceLabel(chartBottom);
  $('split-distance').textContent = distanceLabel(state.result.distance);
  $('split-pace').textContent = `${paceLabel(splits.averagePace)} /км`;
  $('split-time').textContent = durationLabel(splits.seconds * 1000);
  const rows = [];
  const bars = [];
  for (const [index, split] of splits.rows.entries()) {
    const row = document.createElement('tr');
    const lap = document.createElement('th');
    lap.scope = 'row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lap-row-button';
    button.dataset.lap = index;
    button.setAttribute('aria-label', `Подсветить круг ${index + 1} на карте`);
    button.setAttribute('aria-pressed', String(index === state.highlighted));
    button.append(lapSwatch(index), String(index + 1));
    row.addEventListener('click', () => selectLap(index === state.highlighted ? null : index, true));
    lap.append(button);
    row.append(lap);
    for (const value of [distanceLabel(split.distance, true), `${paceLabel(split.pace)} /км`, durationLabel(split.seconds * 1000)]) {
      const cell = document.createElement('td');
      cell.textContent = value;
      row.append(cell);
    }
    row.classList.toggle('is-selected', index === state.highlighted);
    rows.push(row);

    const bar = document.createElement('span');
    bar.className = 'pace-bar';
    const height = 100 * (chartBottom - split.pace) / (chartBottom - chartTop);
    bar.style.height = `${height}%`;
    bar.style.setProperty('--lap-color', routeColor(index));
    bar.classList.toggle('is-muted', state.highlighted !== null && index !== state.highlighted);
    bars.push(bar);
  }
  $('split-rows').replaceChildren(...rows);
  $('pace-bars').replaceChildren(...bars);
}

function renderHistory() {
  const list = $('history-list');
  if (!state.history.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Здесь появятся завершённые пробежки.';
    list.replaceChildren(empty);
    return;
  }
  list.replaceChildren(...state.history.map(recordButton));
  $('recent-run').replaceChildren(recordButton(state.history[0]));
}

function recordButton(run) {
  const button = document.createElement('button');
  button.className = 'record';
  button.type = 'button';
  button.disabled = Boolean(state.active || state.draft);
  const icon = document.createElement('span');
  icon.className = 'section-icon';
  const svg = svgElement('svg', { 'aria-hidden': 'true' });
  svg.append(svgElement('use', { href: '#activity' }));
  icon.append(svg);
  const text = document.createElement('span');
  const title = document.createElement('strong');
  title.className = 'record-title';
  title.textContent = `${run.laps} ${lapUnit(run.laps)} · ${distanceLabel(run.distance)}`;
  const meta = document.createElement('span');
  meta.className = 'record-meta';
  meta.textContent = `${dateFormat.format(run.started ?? run.ended)} · ${paceLabel(buildSplits(run).averagePace)} /км`;
  text.append(title, meta);
  button.append(icon, text);
  button.addEventListener('click', () => openRun(run));
  return button;
}

let noticeTimeout;
function notifyMap(message, timeout = 4400) {
  window.clearTimeout(noticeTimeout);
  const notice = $('map-notice');
  notice.textContent = message;
  notice.hidden = !message;
  if (message && timeout) noticeTimeout = window.setTimeout(() => { notice.hidden = true; }, timeout);
}

function locateMe() {
  if (!navigator.geolocation) {
    notifyMap('На этом устройстве геолокация недоступна.');
    return;
  }
  const button = $('locate-me');
  button.disabled = true;
  notifyMap('Определяем местоположение…', 0);
  navigator.geolocation.getCurrentPosition(({ coords }) => {
    state.position = [coords.latitude, coords.longitude];
    map.setView(project(state.position), 17.5);
    button.disabled = false;
    notifyMap('');
  }, (error) => {
    button.disabled = false;
    notifyMap(error.code === 1 ? 'Разреши доступ к геолокации в Safari.' : 'Не удалось определить местоположение.');
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
}
