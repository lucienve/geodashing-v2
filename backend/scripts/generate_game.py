"""Module for generating globally distributed geodashing points."""

import argparse
import calendar
import datetime
import itertools
import json
import math
import os
import sys
import typing

import geopandas as gpd
import mysql.connector.cursor
import numpy as np
import shapely
import shapely.geometry
import shapely.geometry.base
import shapely.strtree

import backend.scripts.db_utils
import backend.scripts.logging_utils
import backend.scripts.prepare_roads
import backend.scripts.prepare_water
import backend.scripts.road_proximity

LOGGER = backend.scripts.logging_utils.get_script_logger("generate_game")

EARTH_RADIUS_KM: float = 6371.0088
DEFAULT_GRID_SIZE_KM: float = 60.05
MIN_NEIGHBOR_DISTANCE_KM: float = 12.0
MAX_CELL_ATTEMPTS: int = 50
MAX_ROAD_DISTANCE_M: float = 50.0

LatitudeBand = backend.scripts.road_proximity.LatitudeBand
SpatialFilterProtocol = backend.scripts.road_proximity.SpatialFilterProtocol


class SphereNeighborGrid:
    """3D unit-sphere spatial hash grid for enforcing minimum great-circle spacing."""

    def __init__(self,
                 min_distance_km: float = MIN_NEIGHBOR_DISTANCE_KM,
                 earth_radius_km: float = EARTH_RADIUS_KM) -> None:
        """Initializes the spatial hash grid with chord distance buckets."""
        if min_distance_km <= 0:
            raise ValueError(
                f"min_distance_km must be positive, got {min_distance_km}")
        self._min_distance_km = min_distance_km
        self._earth_radius_km = earth_radius_km
        # Great circle distance d to 3D unit chord length: c = 2 * sin(d / (2 * R))
        self._chord_dist = 2.0 * math.sin(min_distance_km /
                                          (2.0 * earth_radius_km))
        self._chord_dist_sq = self._chord_dist**2
        self._cell_size = self._chord_dist
        self._grid: dict[tuple[int, int, int], list[tuple[float, float,
                                                          float]]] = {}
        self._count = 0

    def _to_unit_vector(self, lon: float,
                        lat: float) -> tuple[float, float, float]:
        """Converts (longitude, latitude) in degrees to 3D unit coordinates (x, y, z)."""
        lat_rad = math.radians(lat)
        lon_rad = math.radians(lon)
        cos_lat = math.cos(lat_rad)
        x = cos_lat * math.cos(lon_rad)
        y = cos_lat * math.sin(lon_rad)
        z = math.sin(lat_rad)
        return x, y, z

    def _get_key(self, x: float, y: float, z: float) -> tuple[int, int, int]:
        """Maps 3D coordinates to a discrete bucket key."""
        return (math.floor(x / self._cell_size),
                math.floor(y / self._cell_size),
                math.floor(z / self._cell_size))

    def _is_too_close(self, x: float, y: float, z: float,
                      pts: list[tuple[float, float, float]]) -> bool:
        """Determines if (x, y, z) is within chord distance of any stored points."""
        for ox, oy, oz in pts:
            dist_sq = (x - ox)**2 + (y - oy)**2 + (z - oz)**2
            if dist_sq < self._chord_dist_sq:
                return True
        return False

    def can_place(self, lon: float, lat: float) -> bool:
        """Checks if a point is at least min_distance_km from all stored points."""
        x, y, z = self._to_unit_vector(lon, lat)
        bx, by, bz = self._get_key(x, y, z)

        for dx, dy, dz in itertools.product((-1, 0, 1), repeat=3):
            stored_pts = self._grid.get((bx + dx, by + dy, bz + dz))
            if stored_pts and self._is_too_close(x, y, z, stored_pts):
                return False
        return True

    def insert(self, lon: float, lat: float) -> bool:
        """Inserts a point if it meets the minimum distance constraint."""
        if not self.can_place(lon, lat):
            return False
        x, y, z = self._to_unit_vector(lon, lat)
        key = self._get_key(x, y, z)
        self._grid.setdefault(key, []).append((x, y, z))
        self._count += 1
        return True

    def count(self) -> int:
        """Returns the number of accepted points in the grid."""
        return self._count


def build_spherical_grid(
        grid_size_km: float = DEFAULT_GRID_SIZE_KM,
        earth_radius_km: float = EARTH_RADIUS_KM) -> list[LatitudeBand]:
    """Divides the globe into staggered spherical trapezoids of approximately grid_size_km."""
    if grid_size_km <= 0:
        raise ValueError(f"grid_size_km must be positive, got {grid_size_km}")

    dlat = math.degrees(grid_size_km / earth_radius_km)
    lat_shift = float(np.random.uniform(0.0, dlat))

    bands: list[LatitudeBand] = []
    lat_cursor = -90.0
    band_idx = 0

    while lat_cursor < 90.0:
        if band_idx == 0 and lat_shift > 0.0:
            lat_next = min(90.0, -90.0 + lat_shift)
        else:
            lat_next = min(90.0, lat_cursor + dlat)

        if lat_next - lat_cursor > 1e-6:
            lat_center = 0.5 * (lat_cursor + lat_next)
            circumference = 2.0 * math.pi * earth_radius_km * math.cos(
                math.radians(lat_center))
            num_cells = max(1, round(circumference / grid_size_km))
            dlon = 360.0 / num_cells
            lon_offset = -180.0 + float(np.random.uniform(0.0, dlon))

            bands.append(
                LatitudeBand(band_idx=band_idx,
                             lat_min=lat_cursor,
                             lat_max=lat_next,
                             lon_offset=lon_offset,
                             num_cells=num_cells,
                             dlon=dlon))
            band_idx += 1

        lat_cursor = lat_next

    return bands


def get_cardinal_neighbors(band: LatitudeBand, cell_idx: int,
                           bands: list[LatitudeBand]) -> list[tuple[int, int]]:
    """Identifies the 4 cardinal neighbor cells (East, West, North, South) for a grid cell."""
    neighbors: list[tuple[int, int]] = []

    # East and West within the same latitude band
    neighbors.append((band.band_idx, (cell_idx + 1) % band.num_cells))
    neighbors.append((band.band_idx, (cell_idx - 1) % band.num_cells))

    # Longitude center of current cell normalized to [-180.0, 180.0)
    lon_start = band.lon_offset + cell_idx * band.dlon
    lon_center = ((lon_start + 0.5 * band.dlon + 180.0) % 360.0) - 180.0

    # North neighbor (if not the northernmost band)
    if band.band_idx + 1 < len(bands):
        north_band = bands[band.band_idx + 1]
        north_j = int(((lon_center - north_band.lon_offset) % 360.0) //
                      north_band.dlon) % north_band.num_cells
        neighbors.append((north_band.band_idx, north_j))

    # South neighbor (if not the southernmost band)
    if band.band_idx - 1 >= 0:
        south_band = bands[band.band_idx - 1]
        south_j = int(((lon_center - south_band.lon_offset) % 360.0) //
                      south_band.dlon) % south_band.num_cells
        neighbors.append((south_band.band_idx, south_j))

    return neighbors


def sample_point_in_cell(band: LatitudeBand,
                         cell_idx: int) -> shapely.geometry.Point:
    """Samples a single uniform random geographic point inside a spherical trapezoid cell."""
    sin_min = math.sin(math.radians(band.lat_min))
    sin_max = math.sin(math.radians(band.lat_max))
    u = float(np.random.uniform(sin_min, sin_max))
    lat = math.degrees(math.asin(max(-1.0, min(1.0, u))))

    v = float(np.random.uniform(0.0, 1.0))
    raw_lon = band.lon_offset + (cell_idx + v) * band.dlon
    lon = ((raw_lon + 180.0) % 360.0) - 180.0

    return shapely.geometry.Point(lon, lat)


get_cell_bboxes = backend.scripts.road_proximity.get_cell_bboxes


def _find_valid_cell_point(
        band: LatitudeBand, cell_idx: int, initial_pt: shapely.geometry.Point,
        spatial_filter: SpatialFilterProtocol,
        neighbor_grid: SphereNeighborGrid) -> shapely.geometry.Point | None:
    """Finds a non-colliding dry-land point in the cell, retrying up to MAX_CELL_ATTEMPTS."""
    if neighbor_grid.insert(initial_pt.x, initial_pt.y):
        return initial_pt

    for _ in range(MAX_CELL_ATTEMPTS):
        cand = sample_point_in_cell(band, cell_idx)
        if neighbor_grid.can_place(cand.x, cand.y):
            if spatial_filter.filter_valid_indices([cand]):
                neighbor_grid.insert(cand.x, cand.y)
                return cand
    return None


def load_blocklist(bad_words_path: str) -> set[str]:
    """Loads a set of blocked 4-letter strings from a file."""
    if not os.path.exists(bad_words_path):
        raise FileNotFoundError(
            f"Profanity blocklist not found at {bad_words_path}")
    try:
        with open(bad_words_path, 'r', encoding='utf-8') as f:
            return set(line.strip().upper() for line in f
                       if len(line.strip()) == 4)
    except OSError as e:
        raise RuntimeError(
            f"Failed to read profanity blocklist at {bad_words_path}: {e}"
        ) from e


def int_to_letters(index: int) -> str:
    """Converts an integer to a 4-letter alphabetic sequence string."""
    result: list[str] = []
    for _ in range(4):
        result.append(chr(65 + (index % 26)))
        index //= 26
    return "".join(reversed(result))


def generate_valid_sequence_id(start_index: int,
                               blocklist: set[str]) -> tuple[str, int]:
    """Finds the next valid alphabetic sequence ID not present in the blocklist."""
    current = start_index
    while True:
        seq = int_to_letters(current)
        if seq not in blocklist:
            return seq, current + 1
        current += 1


def lookup_game_title(year: int, month: int, titles_path: str) -> str | None:
    """Looks up a pre-configured YYYY-MM game title from a JSON file."""
    if not os.path.exists(titles_path):
        raise FileNotFoundError(f"Game titles file not found at {titles_path}")
    try:
        with open(titles_path, 'r', encoding='utf-8') as f:
            titles_dict = json.load(f)
    except (OSError, UnicodeDecodeError, json.JSONDecodeError) as e:
        raise RuntimeError(
            f"Failed to read game titles file at '{titles_path}': {e}") from e

    if not isinstance(titles_dict, dict):
        raise RuntimeError(
            f"Invalid game titles format in '{titles_path}': expected a JSON object."
        )

    month_key = f"{year:04d}-{month:02d}"
    if month_key in titles_dict:
        raw_title = titles_dict[month_key]
        if isinstance(raw_title, str) and raw_title.strip():
            return raw_title.strip()
    return None


def _resolve_target_month(year: int | None,
                          month: int | None) -> tuple[int, int]:
    """Resolves and validates the target (year, month) for game generation."""
    now = datetime.datetime.now()
    target_year = year if year is not None else now.year
    target_month = month if month is not None else now.month

    if not datetime.MINYEAR <= target_year <= datetime.MAXYEAR:
        raise ValueError(
            f"Year must be between {datetime.MINYEAR} and {datetime.MAXYEAR}, "
            f"got {target_year}.")
    if not 1 <= target_month <= 12:
        raise ValueError(
            f"Month must be between 1 and 12, got {target_month}.")
    return target_year, target_month


def resolve_game_title(title: str | None, year: int, month: int,
                       titles_path: str) -> str:
    """Resolves the game title from an explicit override or the titles JSON file."""
    if title is not None:
        stripped = title.strip()
        if not stripped:
            raise ValueError(
                "Game title provided via --title cannot be empty.")
        return stripped

    found_title = lookup_game_title(year, month, titles_path)
    if found_title is None:
        raise ValueError(f"No --title specified and no title entry found for "
                         f"{year:04d}-{month:02d} in {titles_path}.")
    return found_title


def initialize_new_game(cursor: mysql.connector.cursor.MySQLCursor,
                        game_title: str,
                        year: int | None = None,
                        month: int | None = None,
                        is_preview: bool = False) -> int:
    """Creates a new game record, retiring active games when `is_preview=False`.

    Args:
        cursor: Active database cursor.
        game_title: Title for the new game.
        year: Optional target year (defaults to current year).
        month: Optional target month 1-12 (defaults to current month).
        is_preview: When True, creates an inactive preview game without retiring
            existing active games.

    Returns:
        int: Newly inserted game ID.

    Raises:
        ValueError: If a game already exists for the target `(year, month)`.
        RuntimeError: If `cursor.lastrowid` is unavailable after insert.
    """
    now = datetime.datetime.now()
    if year is None:
        year = now.year
    if month is None:
        month = now.month

    _, last_day = calendar.monthrange(year, month)
    start_time = datetime.datetime(year, month, 1, 0, 0, 0)
    end_time = datetime.datetime(year, month, last_day, 23, 59, 59)

    cursor.execute(
        "SELECT id, title FROM games WHERE YEAR(start_time) = %s AND MONTH(start_time) = %s",
        (year, month))
    existing = cursor.fetchone()
    if existing:
        raise ValueError(
            f"A game for {year}-{month:02d} already exists (Game {existing[0]}: '{existing[1]}'). "
            "Duplicate creation blocked.")

    if not is_preview:
        LOGGER.info("Marking previous games as inactive...")
        cursor.execute("UPDATE games SET is_active = FALSE")
        LOGGER.info("Initializing new active game with title '%s'...",
                    game_title)
        insert_game_sql = """
            INSERT INTO games (title, start_time, end_time, is_active)
            VALUES (%s, %s, %s, True)
        """
    else:
        LOGGER.info("Initializing new preview game with title '%s'...",
                    game_title)
        insert_game_sql = """
            INSERT INTO games (title, start_time, end_time, is_active)
            VALUES (%s, %s, %s, False)
        """

    cursor.execute(insert_game_sql, (game_title, start_time, end_time))
    if cursor.lastrowid is None:
        raise RuntimeError("Failed to retrieve lastrowid for new game insert.")
    return cursor.lastrowid


def bulk_insert_dashpoints(cursor: mysql.connector.cursor.MySQLCursor,
                           points: list[shapely.geometry.Point], game_id: int,
                           bad_words_path: str) -> None:
    """Inserts dashpoints systematically in chunks."""
    blocklist = load_blocklist(bad_words_path)
    current_seq_index = 0

    insert_dp_sql = """
        INSERT INTO dashpoints (id, game_id, location, country_code, state_province)
        VALUES (%s, %s, ST_GeomFromText(%s, 4326), NULL, NULL)
    """

    batch_size = 5000
    for i in range(0, len(points), batch_size):
        batch_data: list[tuple[str, int, str]] = []
        for point in points[i:i + batch_size]:
            seq_str, current_seq_index = generate_valid_sequence_id(
                current_seq_index, blocklist)
            dashpoint_id = f"GD{game_id:03d}-{seq_str}"
            # MySQL 8 SRID 4326 strictly enforces (Latitude Longitude) coordinate ordering
            wkt_string = f"POINT({point.y} {point.x})"
            batch_data.append((dashpoint_id, game_id, wkt_string))

        cursor.executemany(insert_dp_sql, batch_data)


def seed_database(points: list[shapely.geometry.Point], config_path: str,
                  game_title: str, bad_words_path: str,
                  **kwargs: typing.Any) -> None:
    """Seeds generated Dashpoints into the database under a new active or preview game.

    Args:
        points (list[shapely.geometry.Point]): Validated Point geometries to insert.
        config_path (str): The path to the PHP backend config.ini.
        game_title (str): Brief descriptive title of the game.
        bad_words_path (str): Path to the profanity filter blocklist.
        **kwargs: Optional overrides including 'year' (int), 'month' (int),
                  and 'is_preview' (bool) for generating inactive games.

    Raises:
        RuntimeError: If database initialization or seeding fails.
    """
    LOGGER.info("Connecting to the database to seed points...")
    try:
        with backend.scripts.db_utils.db_session(config_path) as (conn,
                                                                  cursor):
            year = kwargs.get('year')
            month = kwargs.get('month')
            is_preview = kwargs.get('is_preview')

            year_val = int(year) if year is not None else None
            month_val = int(month) if month is not None else None
            is_preview_val = bool(
                is_preview) if is_preview is not None else False

            game_id = initialize_new_game(cursor, game_title, year_val,
                                          month_val, is_preview_val)

            LOGGER.info(
                "Bulk inserting %d Dashpoints for Game ID format GD%03d...",
                len(points),
                game_id,
            )
            bulk_insert_dashpoints(cursor, points, game_id, bad_words_path)

            conn.commit()
            LOGGER.info("Database seeding completed successfully!")

    except Exception as e:
        raise RuntimeError(f"Failed to seed database: {e}") from e


def generate_spherical_points(num_points: int) -> list[shapely.geometry.Point]:
    """Generates random global coordinates with equal geographic density.

    Args:
        num_points (int): The number of raw points to generate.

    Returns:
        list[shapely.geometry.Point]: A list of Shapely Point objects in WGS84 coordinates.
    """
    lons = np.random.uniform(-180, 180, num_points)
    # asin expects value between -1 and 1
    # random distribution for latitude
    v = np.random.uniform(-1, 1, num_points)
    lats = np.degrees(np.arcsin(v))

    return [shapely.geometry.Point(lon, lat) for lon, lat in zip(lons, lats)]


subdivide_geometry = backend.scripts.prepare_water.subdivide_geometry
SpatialFilter = backend.scripts.prepare_water.SpatialFilter
build_spatial_filter = backend.scripts.prepare_water.build_spatial_filter


def generate_valid_dashpoints(
    target_count: int = 2000,
    water_gpkg_path: str = backend.scripts.prepare_water.
    DEFAULT_WATER_GPKG_PATH,
) -> list[shapely.geometry.Point]:
    """Generates valid dashpoints ensuring they are on land or <= 100m offshore.

    Algorithm:
        1. Builds a spatial filter via `build_spatial_filter()`: uses
           `GpkgSpatialFilter` (SQLite R-tree envelopes + on-demand local clipped
           WKB projected to EPSG:6933) for indexed GeoPackages, or the in-memory
           `SpatialFilter` fallback (1,000,000m subdivision and selective
           preparation for polygons with >= 250 vertices).
        2. Generates uniform random global spherical coordinates in batches.
        3. Filters candidates on dry land (or within 100m of dry land) using
           `filter_valid_indices()` until `target_count` points are collected.

    Args:
        target_count (int): The number of valid points to generate.
        water_gpkg_path (str): The path to the water/coastline GeoPackage file.

    Returns:
        list[shapely.geometry.Point]: A list of valid Shapely Point objects.

    Raises:
        FileNotFoundError: If the water GeoPackage cannot be found or read.
    """
    spatial_filter = build_spatial_filter(water_gpkg_path)

    valid_points: list[shapely.geometry.Point] = []
    batch_size = 50000 if target_count > 10000 else 10000

    LOGGER.info("Generating valid dashpoints...")
    while len(valid_points) < target_count:
        raw_points = generate_spherical_points(batch_size)
        valid_indices = spatial_filter.filter_valid_indices(raw_points)
        valid_points.extend(raw_points[i] for i in sorted(valid_indices))

        if len(valid_points) % 1000 == 0 or len(valid_points) >= target_count:
            LOGGER.info(
                "Generated %d / %d valid dashpoints...",
                min(len(valid_points), target_count),
                target_count,
            )

    return valid_points[:target_count]


def _collect_all_grid_cells(
        bands: list[LatitudeBand]) -> list[tuple[LatitudeBand, int]]:
    """Flattens all bands into a list of (band, cell_idx) coordinate cells."""
    return [(band, cell_idx) for band in bands
            for cell_idx in range(band.num_cells)]


def _place_shuffled_darts(
        darts: list[tuple[LatitudeBand, int, shapely.geometry.Point]],
        spatial_filter: SpatialFilterProtocol,
        neighbor_grid: SphereNeighborGrid,
        accepted_points: list[shapely.geometry.Point]) -> None:
    """Places darts in random order, retrying any 12km collisions."""
    rng = np.random.default_rng()
    for i in rng.permutation(len(darts)):
        b, c, pt = darts[i]
        placed = _find_valid_cell_point(b, c, pt, spatial_filter,
                                        neighbor_grid)
        if placed is not None:
            accepted_points.append(placed)


def _execute_pass1(
    bands: list[LatitudeBand], spatial_filter: SpatialFilterProtocol,
    neighbor_grid: SphereNeighborGrid,
    accepted_points: list[shapely.geometry.Point]
) -> list[tuple[LatitudeBand, int]]:
    """Executes Pass 1 base grid sampling, returning the cells whose initial dart hit water."""
    all_cells = _collect_all_grid_cells(bands)

    LOGGER.info("Generated %d grid cells. Running Pass 1...", len(all_cells))
    pass1_points = [sample_point_in_cell(b, c) for b, c in all_cells]
    valid_indices = spatial_filter.filter_valid_indices(pass1_points)

    water_cells: list[tuple[LatitudeBand, int]] = []
    land_darts: list[tuple[LatitudeBand, int, shapely.geometry.Point]] = []
    for idx, (b, c) in enumerate(all_cells):
        if idx in valid_indices:
            land_darts.append((b, c, pass1_points[idx]))
        else:
            water_cells.append((b, c))

    _place_shuffled_darts(land_darts, spatial_filter, neighbor_grid,
                          accepted_points)
    return water_cells


def _collect_cardinal_candidates(
    water_cells: list[tuple[LatitudeBand, int]], bands: list[LatitudeBand]
) -> list[tuple[LatitudeBand, int, shapely.geometry.Point]]:
    """Generates candidate darts in all cardinal neighbors of water cells."""
    candidates: list[tuple[LatitudeBand, int, shapely.geometry.Point]] = []
    for b, c in water_cells:
        for nb_band_idx, nb_cell_idx in get_cardinal_neighbors(b, c, bands):
            nb_band = bands[nb_band_idx]
            cand = sample_point_in_cell(nb_band, nb_cell_idx)
            candidates.append((nb_band, nb_cell_idx, cand))
    return candidates


def _execute_pass2(water_cells: list[tuple[LatitudeBand,
                                           int]], bands: list[LatitudeBand],
                   spatial_filter: SpatialFilterProtocol,
                   neighbor_grid: SphereNeighborGrid,
                   accepted_points: list[shapely.geometry.Point]) -> None:
    """Executes Pass 2 non-cascading cardinal water redistribution."""
    candidates = _collect_cardinal_candidates(water_cells, bands)
    pts = [item[2] for item in candidates]
    valid_indices = spatial_filter.filter_valid_indices(pts)
    valid_darts = [candidates[i] for i in sorted(valid_indices)]
    _place_shuffled_darts(valid_darts, spatial_filter, neighbor_grid,
                          accepted_points)


def generate_grid_dashpoints(
    grid_size_km: float = DEFAULT_GRID_SIZE_KM,
    water_gpkg_path: str = backend.scripts.prepare_water.
    DEFAULT_WATER_GPKG_PATH,
) -> list[shapely.geometry.Point]:
    """Generates globally distributed dashpoints using a staggered spherical trapezoid grid.

    Algorithm (Two-Pass Point Darts):
        1. Tiles the globe into staggered spherical trapezoid bands of height grid_size_km.
        2. Pass 1: Samples 1 random candidate point per cell.
        3. Identifies dry-land points via `GpkgSpatialFilter` or `SpatialFilter`
           and inserts into `SphereNeighborGrid`, retrying up to `MAX_CELL_ATTEMPTS`
           times if a 12 km collision occurs.
        4. Pass 2: For cells whose Pass 1 point landed in water, throws 1 additional bonus dart
           in each of their 4 cardinal neighbor cells (strictly 1-hop, non-cascading).
        5. Validates Pass 2 points on dry land, retries collisions, and shuffles the final list.

    Args:
        grid_size_km (float): Desired grid cell size in kilometers (default: 60.05).
        water_gpkg_path (str): Path to water/coastline GeoPackage file.

    Returns:
        list[shapely.geometry.Point]: A list of accepted Point geometries.
    """
    spatial_filter = build_spatial_filter(water_gpkg_path)
    bands = build_spherical_grid(grid_size_km)
    neighbor_grid = SphereNeighborGrid()
    accepted_points: list[shapely.geometry.Point] = []

    water_cells = _execute_pass1(bands, spatial_filter, neighbor_grid,
                                 accepted_points)
    LOGGER.info(
        "Pass 1 placed %d points. Running Pass 2 with %d water cells...",
        len(accepted_points),
        len(water_cells),
    )

    _execute_pass2(water_cells, bands, spatial_filter, neighbor_grid,
                   accepted_points)
    LOGGER.info("Grid generation completed: %d total dashpoints placed.",
                len(accepted_points))

    rng = np.random.default_rng()
    rng.shuffle(accepted_points)
    return accepted_points


classify_grid_cells = backend.scripts.road_proximity.classify_grid_cells


def _collect_road_pass2_slots(
    water_cells: list[tuple[LatitudeBand, int]],
    bands: list[LatitudeBand],
    land_cells: list[tuple[LatitudeBand, int]],
) -> tuple[list[tuple[LatitudeBand, int]], dict[tuple[int, int], int]]:
    """Identifies Pass 2 cardinal bonus slots in land neighbor cells."""
    land_cell_map = {(b.band_idx, c): b for b, c in land_cells}
    pass2_counts: dict[tuple[int, int], int] = {}
    pass2_slots: list[tuple[LatitudeBand, int]] = []
    for b, c in water_cells:
        for nb_band_idx, nb_c in get_cardinal_neighbors(b, c, bands):
            if (nb_band_idx, nb_c) in land_cell_map:
                pass2_slots.append((land_cell_map[(nb_band_idx, nb_c)], nb_c))
                pass2_counts[(nb_band_idx, nb_c)] = (pass2_counts.get(
                    (nb_band_idx, nb_c), 0) + 1)
    return pass2_slots, pass2_counts


def _run_road_placement_passes(
    land_cells: list[tuple[LatitudeBand, int]],
    pass2_data: tuple[list[tuple[LatitudeBand, int]], dict[tuple[int, int],
                                                           int]],
    ctx: backend.scripts.road_proximity.RoadPlacementContext,
    accepted_points: list[shapely.geometry.Point],
    verbose: bool = True,
) -> None:
    """Executes Pass 1 and Pass 2 road-proximity candidate placement."""
    pass2_slots, pass2_counts = pass2_data
    if verbose:
        LOGGER.info("Running Pass 1 with %d land cells...", len(land_cells))
    backend.scripts.road_proximity.place_shuffled_road_cells(
        land_cells, ctx, accepted_points, pass2_counts)

    if verbose:
        LOGGER.info(
            "Pass 1 placed %d points. Running Pass 2 with %d cardinal bonus slots...",
            len(accepted_points),
            len(pass2_slots),
        )
    placed_bonus = backend.scripts.road_proximity.place_shuffled_road_cells(
        pass2_slots, ctx, accepted_points, pass2_counts)

    if verbose:
        LOGGER.info(
            "Pass 2 placed %d bonus points. Total road-proximity dashpoints placed: %d",
            placed_bonus,
            len(accepted_points),
        )


def generate_road_proximity_dashpoints(
    grid_size_km: float = DEFAULT_GRID_SIZE_KM,
    water_gpkg_path: str = backend.scripts.prepare_water.
    DEFAULT_WATER_GPKG_PATH,
    roads_input: str | gpd.GeoDataFrame = (
        backend.scripts.prepare_roads.DEFAULT_ROADS_GPKG_PATH),
    verbose: bool = True,
) -> list[shapely.geometry.Point]:
    """Generates globally distributed dashpoints within 50m of drivable roads.

    Algorithm:
        1. Tiles the globe into spherical trapezoid bands using build_spherical_grid.
        2. Classifies cells into dry land cells (> 0% land) and water-only cells (0% land).
        3. Pass 1: Shuffles all land cells and attempts 1 road-proximity point per cell.
        4. Pass 2: For each water-only cell, throws 1 bonus road dart in each cardinal neighbor
           cell that contains land (strictly non-cascading).
        5. Validates candidate points on dry land and enforces 12 km minimum distance spacing.

    Args:
        grid_size_km: Desired grid cell size in kilometers.
        water_gpkg_path: Path to water/coastline GeoPackage file.
        roads_input: Path to road GeoPackage or in-memory GeoDataFrame.
        verbose: Whether to log progress messages.

    Returns:
        list[shapely.geometry.Point]: A list of accepted Point geometries.
    """
    spatial_filter = build_spatial_filter(water_gpkg_path, verbose=verbose)
    bands = build_spherical_grid(grid_size_km)
    neighbor_grid = SphereNeighborGrid()
    accepted_points: list[shapely.geometry.Point] = []

    if verbose:
        LOGGER.info("Classifying spherical grid cells into land and water...")
    land_cells, water_cells = classify_grid_cells(bands, spatial_filter)
    if verbose:
        LOGGER.info("Grid classified: %d land cells, %d water-only cells.",
                    len(land_cells), len(water_cells))

    pass2_data = _collect_road_pass2_slots(water_cells, bands, land_cells)

    ctx = backend.scripts.road_proximity.RoadPlacementContext(
        roads_input=roads_input,
        spatial_filter=spatial_filter,
        neighbor_grid=neighbor_grid,
        road_bounds=backend.scripts.road_proximity.get_roads_total_bounds(
            roads_input),
        cell_candidates={},
        verbose=verbose,
    )

    _run_road_placement_passes(land_cells, pass2_data, ctx, accepted_points,
                               verbose)

    rng = np.random.default_rng()
    rng.shuffle(accepted_points)
    return accepted_points


def main() -> None:
    """Main execution point for generating games."""
    parser = argparse.ArgumentParser(
        description="Geodashing V2 Point Generator Engine")
    parser.add_argument(
        '-c',
        '--count',
        type=int,
        default=35000,
        help=
        "Total dashpoints to generate when --algorithm random is selected (default: 35000)"
    )
    parser.add_argument(
        '-t',
        '--title',
        type=str,
        default=None,
        help=
        ("Brief descriptive title of the game. If omitted, looks up "
         "YYYY-MM in data/game_titles.json and exits with an error if not found."
         ))
    parser.add_argument(
        '-m',
        '--month',
        type=int,
        help=
        "Optional month (1-12) to generate the game for (defaults to current month)"
    )
    parser.add_argument(
        '-y',
        '--year',
        type=int,
        help="Optional year to generate the game for (defaults to current year)"
    )
    parser.add_argument(
        '--preview',
        action='store_true',
        help=
        "Generate the game in an inactive preview state instead of immediately activating it"
    )
    parser.add_argument(
        '--algorithm',
        type=str,
        choices=['random', 'grid', 'road-proximity'],
        default='grid',
        help=
        "Distribution algorithm: 'random', 'grid', or 'road-proximity' (default: grid)"
    )
    parser.add_argument(
        '--grid-size',
        type=float,
        default=DEFAULT_GRID_SIZE_KM,
        help=
        "Cell size in km for grid or road-proximity algorithm (default: 60.05)"
    )
    parser.add_argument(
        '--roads-gpkg',
        type=str,
        default=None,
        help="Optional road GeoPackage path (default: resolved from config.ini)"
    )
    parser.add_argument(
        '--water-gpkg',
        type=str,
        default=None,
        help=
        "Optional water GeoPackage path (default: resolved from config.ini)")
    args = parser.parse_args()

    current_dir = os.path.dirname(os.path.abspath(__file__))
    config_path = os.path.join(current_dir, '../config.ini')
    bad_words_path = os.path.join(current_dir, '../../data/bad_words.txt')

    with backend.scripts.logging_utils.script_logging("generate_game",
                                                      config_path):
        try:
            target_year, target_month = _resolve_target_month(
                args.year, args.month)
            game_title = resolve_game_title(
                args.title, target_year, target_month,
                os.path.join(current_dir, '../../data/game_titles.json'))

            water_path = backend.scripts.prepare_water.resolve_water_gpkg(
                args.water_gpkg, config_path=config_path)

            if args.algorithm == 'grid':
                LOGGER.info(
                    "Generating dashpoints using grid algorithm (size: %s km)...",
                    args.grid_size,
                )
                points = generate_grid_dashpoints(grid_size_km=args.grid_size,
                                                  water_gpkg_path=water_path)
            elif args.algorithm == 'road-proximity':
                LOGGER.info(
                    "Generating dashpoints using road-proximity algorithm (size: %s km)...",
                    args.grid_size,
                )
                roads_path = backend.scripts.prepare_roads.resolve_roads_gpkg(
                    args.roads_gpkg, config_path=config_path)
                points = generate_road_proximity_dashpoints(
                    grid_size_km=args.grid_size,
                    water_gpkg_path=water_path,
                    roads_input=roads_path)
            else:
                target = args.count
                LOGGER.info(
                    "Generating %d dashpoints using random algorithm...",
                    target,
                )
                points = generate_valid_dashpoints(target_count=target,
                                                   water_gpkg_path=water_path)

            # Upload to MySQL
            seed_database(points,
                          config_path,
                          game_title,
                          bad_words_path,
                          year=target_year,
                          month=target_month,
                          is_preview=args.preview)

        except (FileNotFoundError, RuntimeError, ValueError) as e:
            LOGGER.error("Execution Error: %s", e)
            sys.exit(1)


if __name__ == "__main__":
    main()
