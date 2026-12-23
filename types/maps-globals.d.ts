declare const API: {
  resetUserTagsCache?: () => void;
  checkSession?: (gameId: number) => Promise<{ status: string }>;
  loadUserTags?: (gameId: number) => Promise<void>;
};

declare const markerClusterer: {
  MarkerClusterer: new (config: {
    map: google.maps.Map;
    markers?: google.maps.marker.AdvancedMarkerElement[];
    renderer?: {
      render: (cluster: {
        count: number;
        position: google.maps.LatLng;
        markers: GeodashingMarker[];
      }) => google.maps.marker.AdvancedMarkerElement;
    };
  }) => {
    clearMarkers: () => void;
    addMarkers: (markers: google.maps.marker.AdvancedMarkerElement[]) => void;
  };
};

interface GeodashingUserTag {
  color: string;
  shape: string;
}

interface GeodashingDashpoint {
  id: string;
  lat: string | number;
  lon: string | number;
  visit_count?: string | number;
}

interface GeodashingVisit {
  dashpoint_id: string;
  username: string;
  lat: string | number;
  lon: string | number;
  is_attempt?: boolean | number;
}

interface GeodashingGameContext {
  id: number | null;
  is_active: boolean;
  is_preview?: boolean;
  title?: string;
  monthYear?: string;
  start_time?: string;
  has_summary?: boolean;
}

interface GeodashingMarker extends google.maps.marker.AdvancedMarkerElement {
  dashpointId?: string;
  customContainer?: HTMLDivElement;
  pinView?: google.maps.marker.PinElement;
  visitCount?: number;
}

type MockLatLng = Pick<google.maps.LatLng, 'lat' | 'lng'>;

interface MockLatLngBounds {
  getNorthEast(): MockLatLng;
  getSouthWest(): MockLatLng;
}

interface MockControlArray {
  push: (el: HTMLElement) => void;
}

interface MockMapContract {
  controls: Record<number, MockControlArray>;
  getCenter(): MockLatLng;
  setCenter(pos: google.maps.LatLng | google.maps.LatLngLiteral): void;
  panTo(pos: google.maps.LatLng | google.maps.LatLngLiteral): void;
  getZoom(): number;
  setZoom(zoom: number): void;
  getBounds(): MockLatLngBounds;
}

interface MockCircleContract {
  getMap(): MockMapContract | null;
  setMap(targetMap: MockMapContract | null): void;
}

interface MockPolylineContract {
  getMap(): MockMapContract | null;
  setMap(targetMap: MockMapContract | null): void;
  setPath(path: Parameters<google.maps.Polyline['setPath']>[0]): void;
  setOptions(options: Parameters<google.maps.Polyline['setOptions']>[0]): void;
}

type MockEventContract = Pick<
  typeof google.maps.event,
  'addListener' | 'addListenerOnce' | 'trigger'
>;

type MockControlPositionContract = Pick<
  typeof google.maps.ControlPosition,
  | 'TOP_LEFT'
  | 'TOP_RIGHT'
  | 'LEFT_BOTTOM'
  | 'RIGHT_BOTTOM'
  | 'BOTTOM_LEFT'
  | 'BOTTOM_RIGHT'
>;

type MockMapTypeControlStyleContract = Pick<
  typeof google.maps.MapTypeControlStyle,
  'DEFAULT'
>;

type MockMapTypeIdContract = {
  [K in keyof typeof google.maps.MapTypeId]: `${(typeof google.maps.MapTypeId)[K]}`;
};

interface MockAdvancedMarkerContract {
  position:
    | google.maps.LatLng
    | google.maps.LatLngLiteral
    | google.maps.LatLngAltitude
    | google.maps.LatLngAltitudeLiteral
    | null;
  title: google.maps.marker.AdvancedMarkerElement['title'];
  zIndex: google.maps.marker.AdvancedMarkerElement['zIndex'];
  gmpClickable: google.maps.marker.AdvancedMarkerElement['gmpClickable'];
  content: google.maps.marker.AdvancedMarkerElement['content'];
  map: MockMapContract | null;
  addEventListener(type: string, handler: EventListener): void;
  removeEventListener(type: string, handler: EventListener): void;
}

interface MockGoogleNamespace {
  maps: {
    ControlPosition: MockControlPositionContract;
    MapTypeControlStyle: MockMapTypeControlStyleContract;
    MapTypeId: MockMapTypeIdContract;
    event: MockEventContract;
    Map: new (
      container: HTMLElement,
      options?: google.maps.MapOptions,
    ) => MockMapContract;
    Circle: new (options?: google.maps.CircleOptions) => MockCircleContract;
    Polyline: new (
      options?: google.maps.PolylineOptions,
    ) => MockPolylineContract;
    marker: {
      PinElement: new (
        options?: google.maps.marker.PinElementOptions,
      ) => HTMLDivElement;
      AdvancedMarkerElement: new (
        options?: google.maps.marker.AdvancedMarkerElementOptions,
      ) => MockAdvancedMarkerContract;
    };
  };
}

interface MockMarkerClustererNamespace {
  MarkerClusterer: new (config: {
    map: MockMapContract;
    markers?: MockAdvancedMarkerContract[];
  }) => {
    clearMarkers: () => void;
    addMarkers: (markers: MockAdvancedMarkerContract[]) => void;
  };
}

interface Window {
  markerClusterer?: MockMarkerClustererNamespace;
  ensureMapLoaded?: (route?: string) => void;
  initMap?: () => void;
  refreshMapBounds?: () => void;
  resetUserTags?: () => void;
  updateMarkerTag?: (
    dashpointId: string,
    tagData: GeodashingUserTag | null,
  ) => void;
  processProximityRadar?: (pos: { lat: number; lng: number }) => void;
  hideRadarHUD?: () => void;
  __geodashingMap?: google.maps.Map;
  __pendingMapFocus?: {
    lat: string | number;
    lng: string | number;
    zoom?: number;
  } | null;
  currentResolvedRoute?: string;
  currentGameContext?: GeodashingGameContext;
  loadedDashpoints?: GeodashingDashpoint[];
  currentUserTags?: Record<string, GeodashingUserTag>;
  currentUserPosition?: { lat: number; lng: number };
  mockGeolocation?: Geolocation;
  calculateDistance?: (
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number,
  ) => number;
  VisibilityManager?: new (
    onVisible: () => void,
    onHidden: () => void,
  ) => { start: () => void };
  _openedFromMapMarkerId?: string;
}
