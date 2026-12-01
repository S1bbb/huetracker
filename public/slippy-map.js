import { MAX_LAT, metersPerWorldUnit, project, unproject } from './route.js';

const TILE_SIZE = 256;
const MIN_ZOOM = 3;
const MAX_TILE_ZOOM = 19;
const MAX_ZOOM = 22;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const measure = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

export class SlippyMap {
  constructor(element, layers, settings) {
    this.element = element;
    this.tiles = layers.tiles;
    this.scaleLabel = layers.scale;
    this.drawOverlay = settings.drawOverlay;
    this.onPoint = settings.onPoint;
    this.onTileState = settings.onTileState;
    this.localBounds = settings.localBounds;
    this.center = project(settings.center);
    this.zoom = 17;
    this.width = 0;
    this.height = 0;
    this.pointers = new Map();
    this.tileElements = new Map();
    this.frame = 0;
    this.currentTileState = '';
    this.localMap = document.createElement('img');
    this.localMap.className = 'map-local';
    this.localMap.alt = '';
    this.localMap.draggable = false;
    this.localMap.src = './luzhniki.svg';
    this.tiles.append(this.localMap);
    this.bindInput();
    new ResizeObserver(() => this.redraw()).observe(this.element);
  }

  get scale() { return TILE_SIZE * 2 ** this.zoom; }

  toScreen([x, y]) {
    return [(x - this.center[0]) * this.scale + this.width / 2, (y - this.center[1]) * this.scale + this.height / 2];
  }

  toWorld(x, y) {
    return [(x - this.width / 2) / this.scale + this.center[0], (y - this.height / 2) / this.scale + this.center[1]];
  }

  setView([x, y], zoom = this.zoom) {
    this.center = [clamp(x, 0, 1), clamp(y, 0, 1)];
    this.zoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    this.redraw();
  }

  fit(points) {
    if (!points.length) return;
    const [xs, ys] = [points.map((point) => point[0]), points.map((point) => point[1])];
    const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const width = Math.max(125, this.element.clientWidth - 138);
    const height = Math.max(110, this.element.clientHeight - 108);
    const scale = Math.min(width / Math.max(maxX - minX, 1e-8), height / Math.max(maxY - minY, 1e-8));
    this.setView([(maxX + minX) / 2, (maxY + minY) / 2], Math.min(20.8, Math.log2(scale / TILE_SIZE)));
  }

  zoomBy(change, x = this.width / 2, y = this.height / 2) {
    this.zoomAt(this.zoom + change, this.toWorld(x, y), x, y);
  }

  zoomAt(zoom, anchor, x, y) {
    const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    const scale = TILE_SIZE * 2 ** next;
    this.setView([anchor[0] - (x - this.width / 2) / scale, anchor[1] - (y - this.height / 2) / scale], next);
  }

  redraw() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.width = this.element.clientWidth;
      this.height = this.element.clientHeight;
      if (!this.width || !this.height) return;
      this.drawTiles();
      this.drawOverlay(this);
      this.drawScale();
    });
  }

  drawTiles() {
    const zoom = Math.min(MAX_TILE_ZOOM, Math.round(this.zoom));
    const gridSize = 2 ** zoom;
    const ratio = 2 ** (this.zoom - zoom);
    const tileWidth = TILE_SIZE * ratio;
    const [left, top] = this.toWorld(0, 0);
    const [right, bottom] = this.toWorld(this.width, this.height);
    const [[localLeft, localTop], [localRight, localBottom]] = this.localBounds;
    const [localX, localY] = this.toScreen([localLeft, localTop]);
    this.localMap.style.width = `${(localRight - localLeft) * this.scale}px`;
    this.localMap.style.height = `${(localBottom - localTop) * this.scale}px`;
    this.localMap.style.transform = `translate(${localX}px,${localY}px)`;
    const localOnly = left >= localLeft && right <= localRight && top >= localTop && bottom <= localBottom;
    const visible = new Set();
    if (!localOnly) {
      for (let x = Math.floor(left * gridSize); x <= Math.floor(right * gridSize); x += 1) {
        for (let y = Math.max(0, Math.floor(top * gridSize)); y <= Math.min(gridSize - 1, Math.floor(bottom * gridSize)); y += 1) {
          const key = `${zoom}/${x}/${y}`;
          visible.add(key);
          let tile = this.tileElements.get(key);
          if (!tile) {
            tile = document.createElement('img');
            tile.className = 'map-raster';
            tile.alt = '';
            tile.draggable = false;
            tile.referrerPolicy = 'strict-origin-when-cross-origin';
            tile.addEventListener('load', () => this.updateTileState());
            tile.addEventListener('error', () => this.updateTileState());
            const wrappedX = ((x % gridSize) + gridSize) % gridSize;
            tile.src = `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${y}.png`;
            this.tiles.insertBefore(tile, this.localMap);
            this.tileElements.set(key, tile);
          }
          tile.style.transform = `translate(${Math.floor((x - left * gridSize) * tileWidth)}px,${Math.floor((y - top * gridSize) * tileWidth)}px) scale(${ratio + 0.003})`;
        }
      }
    }
    for (const [key, tile] of this.tileElements) {
      if (visible.has(key)) continue;
      tile.remove();
      this.tileElements.delete(key);
    }
    this.updateTileState();
  }

  updateTileState() {
    const tiles = [...this.tileElements.values()];
    const failed = tiles.length > 0 && tiles.every((tile) => tile.complete && !tile.naturalWidth);
    const state = failed ? 'failed' : '';
    if (state === this.currentTileState) return;
    this.currentTileState = state;
    this.onTileState(state);
  }

  drawScale() {
    const metersPerPixel = metersPerWorldUnit(unproject(this.center)[0]) / this.scale;
    const target = metersPerPixel * 83;
    const step = 10 ** Math.floor(Math.log10(target));
    const meters = (target / step >= 5 ? 5 : target / step >= 2 ? 2 : 1) * step;
    this.scaleLabel.textContent = meters >= 1000 ? `${meters / 1000} км` : `${meters} м`;
    this.scaleLabel.style.width = `${meters / metersPerPixel}px`;
  }

  bindInput() {
    const localPosition = (event) => {
      const bounds = this.element.getBoundingClientRect();
      return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
    };
    this.element.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('button, a')) return;
      const point = localPosition(event);
      this.element.setPointerCapture(event.pointerId);
      this.pointers.set(event.pointerId, point);
      if (this.pointers.size === 1) this.gesture = { start: point, center: this.center, moved: false };
      if (this.pointers.size === 2) {
        const [a, b] = this.pointers.values();
        const anchor = midpoint(a, b);
        this.gesture = { moved: true, pinch: Math.max(1, measure(a, b)), zoom: this.zoom, anchor: this.toWorld(anchor.x, anchor.y) };
      }
    });
    this.element.addEventListener('pointermove', (event) => {
      if (!this.pointers.has(event.pointerId)) return;
      const point = localPosition(event);
      this.pointers.set(event.pointerId, point);
      if (this.pointers.size >= 2) {
        const [a, b] = this.pointers.values();
        const middle = midpoint(a, b);
        this.zoomAt(this.gesture.zoom + Math.log2(Math.max(1, measure(a, b)) / this.gesture.pinch), this.gesture.anchor, middle.x, middle.y);
        return;
      }
      const { start, center } = this.gesture;
      if (this.gesture.moved || measure(start, point) > 5) {
        this.gesture.moved = true;
        this.setView([center[0] - (point.x - start.x) / this.scale, center[1] - (point.y - start.y) / this.scale]);
      }
    });
    const release = (event) => {
      if (!this.pointers.delete(event.pointerId)) return;
      if (this.pointers.size === 1) {
        this.gesture = { start: this.pointers.values().next().value, center: this.center, moved: true };
      } else if (this.pointers.size === 0 && !this.gesture.moved && event.type === 'pointerup') {
        const { x, y } = localPosition(event);
        const [lat, lon] = unproject(this.toWorld(x, y));
        this.onPoint([clamp(lat, -MAX_LAT, MAX_LAT), clamp(lon, -180, 180)]);
      }
    };
    this.element.addEventListener('pointerup', release);
    this.element.addEventListener('pointercancel', release);
    this.element.addEventListener('lostpointercapture', release);
    this.element.addEventListener('wheel', (event) => {
      if (event.target.closest('button, a')) return;
      event.preventDefault();
      const { x, y } = localPosition(event);
      const delta = event.deltaY * (event.deltaMode === 1 ? 14 : 1);
      this.zoomBy(clamp(-delta / 280, -.55, .55), x, y);
    }, { passive: false });
    this.element.addEventListener('keydown', (event) => {
      if (event.target !== this.element) return;
      const moves = { ArrowUp: [0, -70], ArrowDown: [0, 70], ArrowLeft: [-70, 0], ArrowRight: [70, 0] };
      if (moves[event.key]) {
        const [dx, dy] = moves[event.key];
        this.setView(this.toWorld(this.width / 2 + dx, this.height / 2 + dy));
      } else if (['+', '=', '-'].includes(event.key)) {
        this.zoomBy(event.key === '-' ? -1 : 1);
      } else if (event.key === 'Enter' || event.key === ' ') {
        this.onPoint(unproject(this.center));
      } else {
        return;
      }
      event.preventDefault();
    });
  }
}
