/**
 * @fileoverview Local Google Maps JS API and MarkerClusterer stub for E2E testing.
 *
 * Loaded only when APP_ENV=testing so Playwright runs exercise map routing,
 * markers, zoom gating, and control layouts without calling maps.googleapis.com
 * or unpkg.com.
 */

(function () {
  /** @type {MockControlPositionContract} */
  const ControlPosition = {
    TOP_LEFT: 1,
    TOP_RIGHT: 3,
    LEFT_BOTTOM: 6,
    RIGHT_BOTTOM: 9,
    BOTTOM_LEFT: 10,
    BOTTOM_RIGHT: 12,
  };

  /** @type {MockMapTypeControlStyleContract} */
  const MapTypeControlStyle = {
    DEFAULT: 0,
  };

  /** @type {MockMapTypeIdContract} */
  const MapTypeId = {
    TERRAIN: 'terrain',
    ROADMAP: 'roadmap',
    SATELLITE: 'satellite',
    HYBRID: 'hybrid',
  };

  /**
   * Normalizes a LatLng literal or LatLng-like object into plain numbers.
   * @param {{lat: number|Function, lng: number|Function}|null|undefined} pos Coordinate input.
   * @returns {{lat: number, lng: number}} Normalized coordinate pair.
   */
  function normalizeLatLng(pos) {
    if (!pos) {
      return { lat: 0, lng: 0 };
    }
    const lat = typeof pos.lat === 'function' ? pos.lat() : pos.lat;
    const lng = typeof pos.lng === 'function' ? pos.lng() : pos.lng;
    return { lat: Number(lat), lng: Number(lng) };
  }

  /**
   * Creates a LatLng-compatible object with lat() and lng() accessors.
   * @param {number} lat Latitude in degrees.
   * @param {number} lng Longitude in degrees.
   * @returns {MockLatLng} LatLng-like accessor object.
   */
  function createLatLngObject(lat, lng) {
    return {
      lat: () => lat,
      lng: () => lng,
    };
  }

  /**
   * Ensures a listener map exists on a mock instance.
   * @param {Object} instance Target map or overlay object.
   * @returns {Object<string, Array<Function>>} Listener registry map.
   */
  function getListenerStore(instance) {
    if (!instance.__mockListeners) {
      instance.__mockListeners = {};
    }
    return instance.__mockListeners;
  }

  /** @type {MockEventContract} */
  const eventApi = {
    /**
     * Subscribes a listener function to a named event on a mock instance.
     * @param {Object} instance Target object.
     * @param {string} eventName Event identifier.
     * @param {Function} handler Callback function.
     * @returns {google.maps.MapsEventListener} Listener handle for unsubscribing.
     */
    addListener: function (instance, eventName, handler) {
      const store = getListenerStore(instance);
      if (!store[eventName]) {
        store[eventName] = [];
      }
      store[eventName].push(handler);
      return {
        remove: () => {
          const list = store[eventName];
          if (!list) return;
          const idx = list.indexOf(handler);
          if (idx !== -1) {
            list.splice(idx, 1);
          }
        },
      };
    },

    /**
     * Subscribes a one-shot listener function to a named event on a mock instance.
     * @param {Object} instance Target object.
     * @param {string} eventName Event identifier.
     * @param {Function} handler Callback function.
     * @returns {google.maps.MapsEventListener} Listener handle for unsubscribing.
     */
    addListenerOnce: function (instance, eventName, handler) {
      const listenerRef = eventApi.addListener(
        instance,
        eventName,
        (...args) => {
          listenerRef.remove();
          handler(...args);
        },
      );
      return listenerRef;
    },

    /**
     * Dispatches a named event to a shallow copy of subscribed listeners.
     * @param {Object} instance Target object.
     * @param {string} eventName Event identifier.
     * @param {...*} args Arguments passed to each listener.
     */
    trigger: function (instance, eventName, ...args) {
      const store = getListenerStore(instance);
      const list = store[eventName];
      if (!list || list.length === 0) return;
      [...list].forEach((handler) => {
        handler(...args);
      });
    },
  };

  /**
   * Builds a mock Map/Satellite control with an upward-opening submenu.
   * @returns {HTMLDivElement} Control container element.
   */
  function createMockMapTypeControl() {
    const wrapper = document.createElement('div');
    wrapper.className = 'mock-map-type-control';

    const submenu = document.createElement('div');
    submenu.className = 'mock-map-type-submenu d-none';

    const terrainLabel = document.createElement('label');
    terrainLabel.className = 'mock-map-type-option';
    const terrainCheckbox = document.createElement('input');
    terrainCheckbox.type = 'checkbox';
    terrainCheckbox.checked = true;
    terrainLabel.appendChild(terrainCheckbox);
    terrainLabel.appendChild(document.createTextNode(' Terrain'));

    const labelsLabel = document.createElement('label');
    labelsLabel.className = 'mock-map-type-option';
    const labelsCheckbox = document.createElement('input');
    labelsCheckbox.type = 'checkbox';
    labelsCheckbox.checked = true;
    labelsLabel.appendChild(labelsCheckbox);
    labelsLabel.appendChild(document.createTextNode(' Labels'));

    submenu.appendChild(terrainLabel);
    submenu.appendChild(labelsLabel);

    const mapBtn = document.createElement('button');
    mapBtn.type = 'button';
    mapBtn.className = 'mock-map-type-btn active';
    mapBtn.title = 'Show street map';
    mapBtn.setAttribute('aria-label', 'Show street map');
    mapBtn.textContent = 'Map';

    const satBtn = document.createElement('button');
    satBtn.type = 'button';
    satBtn.className = 'mock-map-type-btn';
    satBtn.title = 'Show satellite imagery';
    satBtn.setAttribute('aria-label', 'Show satellite imagery');
    satBtn.textContent = 'Satellite';

    /**
     * Toggles the visibility of the map type submenu.
     */
    const toggleSubmenu = () => {
      submenu.classList.toggle('d-none');
    };

    mapBtn.addEventListener('click', toggleSubmenu);
    satBtn.addEventListener('click', toggleSubmenu);

    wrapper.appendChild(submenu);
    wrapper.appendChild(mapBtn);
    wrapper.appendChild(satBtn);
    return wrapper;
  }

  /**
   * Minimal DOM-backed stub implementing the google.maps.Map contract.
   * @implements {MockMapContract}
   */
  class MockMap {
    /**
     * Creates a new MockMap instance attached to the target container element.
     * @param {HTMLElement} container Map host container element.
     * @param {google.maps.MapOptions} [options={}] Initial map configuration options.
     */
    constructor(container, options = {}) {
      this._container = container;
      this._center = normalizeLatLng(options.center || { lat: 0, lng: 0 });
      this._zoom = options.zoom ?? 11;
      this._mapTypeId = options.mapTypeId || MapTypeId.TERRAIN;
      this._idleTimer = null;

      this._markersLayer = document.createElement('div');
      this._markersLayer.className = 'mock-map-markers';

      this._bottomLeftControls = document.createElement('div');
      this._bottomLeftControls.className = 'mock-map-controls-bottom-left';

      this._bottomRightControls = document.createElement('div');
      this._bottomRightControls.className = 'mock-map-controls-bottom-right';

      if (this._container) {
        this._container.innerHTML = '';
        this._container.appendChild(this._markersLayer);
        this._container.appendChild(this._bottomLeftControls);
        this._container.appendChild(this._bottomRightControls);
      }

      this.controls = {
        [ControlPosition.LEFT_BOTTOM]: {
          push: (el) => this._bottomLeftControls.appendChild(el),
        },
        [ControlPosition.RIGHT_BOTTOM]: {
          push: (el) => this._bottomRightControls.appendChild(el),
        },
        [ControlPosition.TOP_LEFT]: {
          push: (el) => this._bottomLeftControls.appendChild(el),
        },
        [ControlPosition.TOP_RIGHT]: {
          push: (el) => this._bottomRightControls.appendChild(el),
        },
        [ControlPosition.BOTTOM_LEFT]: {
          push: (el) => this._bottomLeftControls.appendChild(el),
        },
        [ControlPosition.BOTTOM_RIGHT]: {
          push: (el) => this._bottomRightControls.appendChild(el),
        },
      };

      if (options.mapTypeControl) {
        this.controls[ControlPosition.LEFT_BOTTOM].push(
          createMockMapTypeControl(),
        );
      }

      this._scheduleIdle();
    }

    /**
     * Schedules a single coalesced idle event on the next macrotask.
     */
    _scheduleIdle() {
      if (this._idleTimer !== null) {
        clearTimeout(this._idleTimer);
      }
      this._idleTimer = setTimeout(() => {
        this._idleTimer = null;
        eventApi.trigger(this, 'idle');
      }, 0);
    }

    /**
     * Returns the current map center.
     * @returns {MockLatLng} Current center coordinate.
     */
    getCenter() {
      return createLatLngObject(this._center.lat, this._center.lng);
    }

    /**
     * Updates the map center and schedules an idle event.
     * @param {{lat: number|Function, lng: number|Function}} pos New center.
     */
    setCenter(pos) {
      this._center = normalizeLatLng(pos);
      this._scheduleIdle();
    }

    /**
     * Pans the map to the provided coordinates and schedules an idle event.
     * @param {{lat: number|Function, lng: number|Function}} pos Target center.
     */
    panTo(pos) {
      this._center = normalizeLatLng(pos);
      this._scheduleIdle();
    }

    /**
     * Returns the current zoom level.
     * @returns {number} Zoom level.
     */
    getZoom() {
      return this._zoom;
    }

    /**
     * Sets the zoom level, emits zoom_changed synchronously, and schedules idle.
     * @param {number} zoom Target zoom level.
     */
    setZoom(zoom) {
      this._zoom = Number(zoom);
      eventApi.trigger(this, 'zoom_changed');
      this._scheduleIdle();
    }

    /**
     * Computes approximate Web Mercator viewport bounds from container size and zoom.
     * @returns {MockLatLngBounds} Viewport bounds.
     */
    getBounds() {
      const width = (this._container && this._container.clientWidth) || 800;
      const height = (this._container && this._container.clientHeight) || 600;
      const degPerPxLng = 360 / (256 * Math.pow(2, this._zoom));
      const cosLat = Math.max(
        0.01,
        Math.cos((this._center.lat * Math.PI) / 180),
      );
      const degPerPxLat = degPerPxLng * cosLat;
      const halfLng = Math.min(180, Math.max(0.002, (width / 2) * degPerPxLng));
      const halfLat = Math.max(0.002, (height / 2) * degPerPxLat);

      const north = Math.min(85, this._center.lat + halfLat);
      const south = Math.max(-85, this._center.lat - halfLat);
      const east = Math.min(180, this._center.lng + halfLng);
      const west = Math.max(-180, this._center.lng - halfLng);

      return {
        getNorthEast: () => createLatLngObject(north, east),
        getSouthWest: () => createLatLngObject(south, west),
      };
    }
  }

  /**
   * Mock PinElement returning an HTMLDivElement compatible with DOM appendChild.
   * @param {google.maps.marker.PinElementOptions} [options={}] Styling options for the pin element.
   * @returns {HTMLDivElement} Styled DOM element representing the pin.
   */
  function PinElement(options = {}) {
    const el = document.createElement('div');
    el.className = 'mock-pin-element';
    el.textContent = options.glyphText || '';
    if (options.background) {
      el.dataset.background = options.background;
    }
    return el;
  }

  /**
   * DOM-backed stub for google.maps.marker.AdvancedMarkerElement.
   * @implements {MockAdvancedMarkerContract}
   */
  class AdvancedMarkerElement {
    /**
     * Creates a new AdvancedMarkerElement stub.
     * @param {google.maps.marker.AdvancedMarkerElementOptions} [options={}] Marker options.
     */
    constructor(options = {}) {
      this._map = null;
      this._listeners = {};
      this.position = options.position
        ? normalizeLatLng(options.position)
        : null;
      this.title = options.title || '';
      this.zIndex = options.zIndex ?? 0;
      this.gmpClickable = Boolean(options.gmpClickable);

      this._wrapper = document.createElement('div');
      this._wrapper.className = 'mock-marker-wrapper';
      if (this.title) {
        this._wrapper.title = this.title;
      }

      this.content = options.content || null;
      if (this.content instanceof Node) {
        this._wrapper.appendChild(this.content);
      }

      if (options.map) {
        this.map = /** @type {MockMapContract} */ (options.map);
      }
    }

    /**
     * Gets the map instance this marker is currently attached to.
     * @returns {MockMapContract|null} Attached map or null.
     */
    get map() {
      return this._map;
    }

    /**
     * Attaches or detaches the marker element in the map's marker layer.
     * @param {MockMapContract|null} targetMap Target map or null to detach.
     */
    set map(targetMap) {
      if (this._map === targetMap) return;
      if (this._wrapper.parentNode) {
        this._wrapper.parentNode.removeChild(this._wrapper);
      }
      this._map = targetMap || null;
      const markersLayer =
        this._map && /** @type {MockMap} */ (this._map)._markersLayer;
      if (markersLayer) {
        markersLayer.appendChild(this._wrapper);
      }
    }

    /**
     * Registers an event listener on the marker instance.
     * @param {string} type Event name.
     * @param {Function} handler Callback function.
     */
    addEventListener(type, handler) {
      if (!this._listeners[type]) {
        this._listeners[type] = [];
      }
      this._listeners[type].push(handler);
    }

    /**
     * Removes a previously registered event listener on the marker instance.
     * @param {string} type Event name.
     * @param {Function} handler Callback function.
     */
    removeEventListener(type, handler) {
      const list = this._listeners[type];
      if (!list) return;
      const idx = list.indexOf(handler);
      if (idx !== -1) {
        list.splice(idx, 1);
      }
    }
  }

  /**
   * Minimal stateful stub for google.maps.Circle.
   * @implements {MockCircleContract}
   */
  class Circle {
    /**
     * Creates a new Circle stub.
     * @param {google.maps.CircleOptions} [options={}] Circle configuration options.
     */
    constructor(options = {}) {
      this._options = { ...options };
      this._map = /** @type {MockMapContract | null} */ (options.map || null);
    }

    /**
     * Returns the attached map instance.
     * @returns {MockMapContract|null} Attached map or null.
     */
    getMap() {
      return this._map;
    }

    /**
     * Sets the attached map instance.
     * @param {MockMapContract|null} targetMap Target map or null.
     */
    setMap(targetMap) {
      this._map = targetMap || null;
    }
  }

  /**
   * Minimal stateful stub for google.maps.Polyline.
   * @implements {MockPolylineContract}
   */
  class Polyline {
    /**
     * Creates a new Polyline stub.
     * @param {google.maps.PolylineOptions} [options={}] Polyline configuration options.
     */
    constructor(options = {}) {
      this._options = { ...options };
      this._path = options.path || [];
      this._map = /** @type {MockMapContract | null} */ (options.map || null);
    }

    /**
     * Returns the attached map instance.
     * @returns {MockMapContract|null} Attached map or null.
     */
    getMap() {
      return this._map;
    }

    /**
     * Sets the attached map instance.
     * @param {MockMapContract|null} targetMap Target map or null.
     */
    setMap(targetMap) {
      this._map = targetMap || null;
    }

    /**
     * Updates the polyline coordinate path.
     * @param {Parameters<google.maps.Polyline['setPath']>[0]} path Updated path array.
     */
    setPath(path) {
      this._path = path;
    }

    /**
     * Merges updated configuration options into the polyline.
     * @param {Parameters<google.maps.Polyline['setOptions']>[0]} options Option overrides.
     */
    setOptions(options) {
      if (!options) return;
      Object.assign(this._options, options);
      if (Object.prototype.hasOwnProperty.call(options, 'map')) {
        this._map = /** @type {MockMapContract | null} */ (options.map || null);
      }
    }
  }

  /**
   * Direct attach/detach stub for markerClusterer.MarkerClusterer.
   */
  class MarkerClusterer {
    /**
     * Creates a new MarkerClusterer stub and attaches initial markers.
     * @param {{map: MockMapContract, markers?: Array<MockAdvancedMarkerContract>}} config Clusterer configuration.
     */
    constructor({ map: targetMap, markers = [] }) {
      this._map = targetMap || null;
      this._markers = [];
      this.addMarkers(markers);
    }

    /**
     * Detaches and clears all tracked markers.
     */
    clearMarkers() {
      this._markers.forEach((marker) => {
        marker.map = null;
      });
      this._markers = [];
    }

    /**
     * Attaches the provided markers directly to the mock map.
     * @param {Array<MockAdvancedMarkerContract>} markers Markers to mount.
     */
    addMarkers(markers) {
      (markers || []).forEach((marker) => {
        this._markers.push(marker);
        marker.map = this._map;
      });
    }
  }

  const pinElementCtor =
    /** @type {new (options?: google.maps.marker.PinElementOptions) => HTMLDivElement} */ (
      /** @type {unknown} */ (PinElement)
    );

  /** @type {MockGoogleNamespace} */
  const mockGoogle = {
    maps: {
      ControlPosition,
      MapTypeControlStyle,
      MapTypeId,
      event: eventApi,
      Map: MockMap,
      Circle,
      Polyline,
      marker: {
        PinElement: pinElementCtor,
        AdvancedMarkerElement,
      },
    },
  };

  Object.defineProperty(window, 'google', {
    value: mockGoogle,
    writable: true,
    configurable: true,
    enumerable: true,
  });

  window.markerClusterer = {
    MarkerClusterer,
  };

  if (typeof window.initMap === 'function') {
    window.initMap();
  }
})();
