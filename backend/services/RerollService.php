<?php

declare(strict_types=1);

namespace App\Services;

use DomainException;
use Exception;
use PDO;

/**
 * Service handling preview game dashpoint relocation (rerolling).
 */
class RerollService
{
    use MailerTrait;

    /**
     * @var PDO The configured database connection.
     */
    private PDO $db;

    /**
     * @var GeoContextService Geographical context service.
     */
    private GeoContextService $geoService;

    /**
     * @var array<string, mixed> Parsed configuration array.
     */
    private array $config;

    /**
     * Constructor.
     *
     * @param PDO                    $db         The PDO connection.
     * @param GeoContextService|null $geoService Optional injected GeoContextService.
     * @param array<string, mixed>|null $config  Optional injected configuration array.
     */
    public function __construct(PDO $db, ?GeoContextService $geoService = null, ?array $config = null)
    {
        $this->db = $db;
        if ($config === null) {
            $configPath = __DIR__ . '/../config.ini';
            $this->config = (file_exists($configPath) && is_readable($configPath))
                ? (parse_ini_file($configPath, true) ?: [])
                : [];
        } else {
            $this->config = $config;
        }

        if ($geoService === null) {
            $apiKey = $this->config['google']['GOOGLE_MAPS_API_KEY']
                ?? ($this->config['GOOGLE_MAPS_API_KEY'] ?? '');
            $defaultMapsUrl = (getenv('APP_ENV') === 'testing')
                ? 'http://127.0.0.1:8081/api/mock_maps.php?'
                : 'https://maps.googleapis.com';
            $apiBaseUrl = $this->config['google']['GOOGLE_MAPS_API_BASE_URL']
                ?? ($this->config['GOOGLE_MAPS_API_BASE_URL'] ?? $defaultMapsUrl);
            $this->geoService = new GeoContextService($this->db, $apiKey, $apiBaseUrl);
        } else {
            $this->geoService = $geoService;
        }
    }

    /**
     * Rerolls a preview dashpoint within land constraints and configurable radius.
     *
     * @param int         $userId      Authenticated user ID.
     * @param string      $dashpointId Dashpoint identifier.
     * @param string|null $reason      Reason for relocating the dashpoint.
     * @return array<string, mixed> Reroll result payload with old/new coordinates and remaining quota.
     * @throws DomainException|Exception When validation/quota fails or relocation/database update fails.
     */
    public function rerollDashpoint(int $userId, string $dashpointId, ?string $reason = null): array
    {
        $reason = $reason !== null ? trim($reason) : '';
        if ($reason === '') {
            throw new DomainException("Reroll reason is required.");
        }
        if (mb_strlen($reason) >= 100) {
            throw new DomainException("Reroll reason must be less than 100 characters.");
        }

        $rerollSection = $this->config['reroll'] ?? $this->config;

        $rerollEnabled = filter_var($rerollSection['REROLL_ENABLED'] ?? true, FILTER_VALIDATE_BOOLEAN);
        $maxRadiusKm = (float) ($rerollSection['REROLL_MAX_RADIUS_KM'] ?? 10.0);
        $maxRerolls = (int) ($rerollSection['REROLL_MAX_PER_PLAYER'] ?? 3);

        if (!$rerollEnabled) {
            throw new DomainException("Dashpoint rerolling is currently disabled.");
        }

        // 1. Fetch User details and verify finds count
        $stmtUser = $this->db->prepare(
            "SELECT username FROM users WHERE id = :user_id"
        );
        $stmtUser->execute(['user_id' => $userId]);
        $userRow = $stmtUser->fetch();
        if (!$userRow) {
            throw new DomainException("User not found.");
        }
        $username = $userRow['username'];

        $stmtFinds = $this->db->prepare(
            "SELECT COUNT(*) AS find_count FROM visits "
            . "WHERE user_id = :user_id AND is_attempt = FALSE AND status = 'approved'"
        );
        $stmtFinds->execute(['user_id' => $userId]);
        $findsCount = (int) ($stmtFinds->fetch()['find_count'] ?? 0);

        if ($findsCount < 1) {
            throw new DomainException("You must have logged at least 1 verified find to reroll a dashpoint.");
        }

        // 2. Fetch Dashpoint info and game preview status
        $stmtDp = $this->db->prepare(
            "SELECT d.id, d.game_id, ST_Latitude(d.location) AS lat, ST_Longitude(d.location) AS lon,
                    g.start_time, g.end_time, g.is_active
             FROM dashpoints d
             JOIN games g ON d.game_id = g.id
             WHERE d.id = :dashpoint_id"
        );
        $stmtDp->execute(['dashpoint_id' => $dashpointId]);
        $dp = $stmtDp->fetch();

        if (!$dp) {
            throw new DomainException("Dashpoint not found.");
        }

        $gameId = (int) $dp['game_id'];
        $origLat = (float) $dp['lat'];
        $origLon = (float) $dp['lon'];
        $isActive = (bool) $dp['is_active'];
        $startTime = strtotime($dp['start_time']);

        if ($isActive || $startTime <= time()) {
            throw new DomainException("Dashpoints can only be rerolled while the game is in preview.");
        }

        // 3. Verify point has not already been rerolled
        $stmtDpRerolls = $this->db->prepare(
            "SELECT COUNT(*) AS reroll_count FROM dashpoint_rerolls WHERE dashpoint_id = :dashpoint_id"
        );
        $stmtDpRerolls->execute(['dashpoint_id' => $dashpointId]);
        $dpRerollCount = (int) ($stmtDpRerolls->fetch()['reroll_count'] ?? 0);

        if ($dpRerollCount > 0) {
            throw new DomainException("This dashpoint has already been rerolled during preview.");
        }

        // 4. Verify user quota
        $stmtUserRerolls = $this->db->prepare(
            "SELECT COUNT(*) AS user_reroll_count "
            . "FROM dashpoint_rerolls WHERE user_id = :user_id AND game_id = :game_id"
        );
        $stmtUserRerolls->execute(['user_id' => $userId, 'game_id' => $gameId]);
        $userRerollCount = (int) ($stmtUserRerolls->fetch()['user_reroll_count'] ?? 0);

        if ($userRerollCount >= $maxRerolls) {
            throw new DomainException(
                "You have reached your maximum reroll limit of {$maxRerolls} for this game."
            );
        }

        // 5. Execute Python spatial helper script
        $newCoords = $this->executePythonRerollScript($origLat, $origLon, $maxRadiusKm);
        $newLat = (float) $newCoords['lat'];
        $newLon = (float) $newCoords['lon'];

        // 6. Transactional Database Update
        $this->db->beginTransaction();
        try {
            $wktNew = sprintf("POINT(%F %F)", $newLat, $newLon);
            $stmtUpdate = $this->db->prepare(
                "UPDATE dashpoints
                 SET location = ST_GeomFromText(:wkt, 4326), country_code = NULL, state_province = NULL
                 WHERE id = :dashpoint_id"
            );
            $stmtUpdate->execute(['wkt' => $wktNew, 'dashpoint_id' => $dashpointId]);

            $wktOld = sprintf("POINT(%F %F)", $origLat, $origLon);
            $stmtInsertLog = $this->db->prepare(
                "INSERT INTO dashpoint_rerolls "
                . "(dashpoint_id, game_id, user_id, old_location, new_location, reason) "
                . "VALUES (:dashpoint_id, :game_id, :user_id, "
                . "ST_GeomFromText(:old_wkt, 4326), ST_GeomFromText(:new_wkt, 4326), :reason)"
            );
            $stmtInsertLog->execute([
                'dashpoint_id' => $dashpointId,
                'game_id' => $gameId,
                'user_id' => $userId,
                'old_wkt' => $wktOld,
                'new_wkt' => $wktNew,
                'reason' => $reason
            ]);

            // Purge private tags associated with this relocated dashpoint
            $stmtPurgeTags = $this->db->prepare(
                "DELETE FROM user_dashpoint_tags WHERE dashpoint_id = :dashpoint_id"
            );
            $stmtPurgeTags->execute(['dashpoint_id' => $dashpointId]);

            $this->db->commit();
        } catch (Exception $e) {
            $this->db->rollBack();
            throw new Exception("Database update failed during reroll: " . $e->getMessage());
        }

        $rerollsLeft = $maxRerolls - ($userRerollCount + 1);

        $oldGeoContext = $this->geoService->getDashpointContext($origLat, $origLon, $dashpointId);

        // 7. Dispatch Email Notification
        $this->sendRerollNotificationEmail(
            $username,
            $dashpointId,
            $origLat,
            $origLon,
            $newLat,
            $newLon,
            $rerollsLeft,
            $maxRerolls,
            $reason,
            $oldGeoContext
        );

        return [
            "status" => "success",
            "message" => "Dashpoint successfully rerolled.",
            "dashpoint_id" => $dashpointId,
            "old_lat" => $origLat,
            "old_lon" => $origLon,
            "new_lat" => $newLat,
            "new_lon" => $newLon,
            "rerolls_left" => $rerollsLeft,
            "max_rerolls" => $maxRerolls
        ];
    }

    /**
     * Resolves the UV binary path from configuration, known system locations, or PATH.
     *
     * @return string|null Absolute or PATH-resolved uv binary path, or null if not found.
     */
    public function resolveUvBinary(): ?string
    {
        $configured = $this->config['config']['UV_BIN']
            ?? ($this->config['system']['UV_BIN']
            ?? ($this->config['reroll']['UV_BIN']
            ?? null));

        if ($configured !== null && $configured !== '') {
            $configured = trim((string)$configured, "\"' ");
            if ($configured !== '') {
                return $configured;
            }
        }

        $candidates = [
            '/usr/local/bin/uv',
            '/usr/bin/uv',
        ];
        foreach ($candidates as $cand) {
            if (file_exists($cand) && is_executable($cand)) {
                return $cand;
            }
        }

        $whichUv = trim((string)shell_exec('command -v uv 2>/dev/null || which uv 2>/dev/null'));
        if ($whichUv !== '' && file_exists($whichUv) && is_executable($whichUv)) {
            return $whichUv;
        }

        return null;
    }

    /**
     * Resolves the configured or default water GeoPackage path.
     *
     * @return string Resolved filesystem path to the water GeoPackage.
     */
    public function resolveWaterGpkgPath(): string
    {
        $projectRoot = dirname(__DIR__, 2);
        $configured = $this->config['gcs']['WATER_GPKG_PATH']
            ?? ($this->config['game']['WATER_GPKG_PATH']
            ?? ($this->config['WATER_GPKG_PATH'] ?? ''));

        $configured = is_string($configured) ? trim($configured) : '';
        if ($configured === '') {
            return $projectRoot . '/data/world_osm_water.gpkg';
        }

        if (str_starts_with($configured, '/') || (strlen($configured) > 2 && $configured[1] === ':')) {
            return $configured;
        }

        return $projectRoot . '/' . ltrim($configured, '/');
    }

    /**
     * Validates that the water GeoPackage exists, is non-empty, and <= 6 months old.
     *
     * @param string $waterGpkgPath Path to the water GeoPackage.
     * @return void
     * @throws Exception If the GeoPackage is missing, unreadable, empty, or older than 180 days.
     */
    public function validateWaterGpkg(string $waterGpkgPath): void
    {
        if (!file_exists($waterGpkgPath) || !is_readable($waterGpkgPath) || (filesize($waterGpkgPath) ?: 0) <= 0) {
            throw new Exception(
                "Water dataset '{$waterGpkgPath}' is missing or empty. "
                . "See data/README.md for instructions on downloading it via 'gcloud storage cp'."
            );
        }

        $mtime = filemtime($waterGpkgPath);
        if ($mtime !== false) {
            $ageSeconds = time() - $mtime;
            if ($ageSeconds > 180 * 86400) {
                $ageDays = (int)floor($ageSeconds / 86400);
                throw new Exception(
                    "Water dataset '{$waterGpkgPath}' is more than 6 months old ({$ageDays} days). "
                    . "See data/README.md for instructions on refreshing and downloading an updated "
                    . "dataset via 'gcloud storage cp'."
                );
            }
        }
    }

    /**
     * Builds the execution command for relocating a dashpoint.
     *
     * @param float  $origLat     Original latitude.
     * @param float  $origLon     Original longitude.
     * @param float  $maxRadiusKm Maximum relocation radius in kilometers.
     * @param string $tempFile    Temporary output JSON file path.
     * @return string Shell command string to invoke reroll_dashpoint.py.
     */
    public function buildRerollCommand(
        float $origLat,
        float $origLon,
        float $maxRadiusKm,
        string $tempFile
    ): string {
        $projectRoot = dirname(__DIR__, 2);
        $scriptPath = __DIR__ . '/../scripts/reroll_dashpoint.py';
        $waterGpkgPath = $this->resolveWaterGpkgPath();
        $datasetArgs = '--water-gpkg ' . escapeshellarg($waterGpkgPath);

        $uvBin = $this->resolveUvBinary();
        if ($uvBin !== null) {
            return sprintf(
                'UV_CACHE_DIR=/tmp/uv-cache PYTHONPATH=%s %s run --no-sync --no-dev --project %s python %s'
                . ' --lat %F --lon %F --max-radius-km %F %s --output-file %s 2>&1',
                escapeshellarg($projectRoot),
                escapeshellarg($uvBin),
                escapeshellarg($projectRoot),
                escapeshellarg($scriptPath),
                $origLat,
                $origLon,
                $maxRadiusKm,
                $datasetArgs,
                escapeshellarg($tempFile)
            );
        }

        $pythonBin = $projectRoot . '/.venv/bin/python';
        if (!file_exists($pythonBin)) {
            $pythonBinWin = $projectRoot . '/.venv/Scripts/python.exe';
            if (file_exists($pythonBinWin)) {
                $pythonBin = $pythonBinWin;
            } else {
                $pythonBin = 'python3';
            }
        }

        return sprintf(
            'PYTHONPATH=%s %s %s --lat %F --lon %F --max-radius-km %F '
            . '%s --output-file %s 2>&1',
            escapeshellarg($projectRoot),
            escapeshellarg($pythonBin),
            escapeshellarg($scriptPath),
            $origLat,
            $origLon,
            $maxRadiusKm,
            $datasetArgs,
            escapeshellarg($tempFile)
        );
    }

    /**
     * Executes the Python reroll CLI script. Protected for unit test overriding.
     *
     * @param float $origLat     Original latitude.
     * @param float $origLon     Original longitude.
     * @param float $maxRadiusKm Maximum relocation radius in kilometers.
     * @return array<string, mixed> Decoded JSON output from reroll_dashpoint.py.
     * @throws Exception If the dataset is invalid or script execution fails.
     */
    protected function executePythonRerollScript(float $origLat, float $origLon, float $maxRadiusKm): array
    {
        if (getenv('APP_ENV') === 'testing') {
            return [
                'status' => 'success',
                'lat' => $origLat + 0.005,
                'lon' => $origLon + 0.005
            ];
        }

        $waterGpkgPath = $this->resolveWaterGpkgPath();
        $this->validateWaterGpkg($waterGpkgPath);

        $tempFile = tempnam(sys_get_temp_dir(), 'gd_reroll_');
        if ($tempFile === false) {
            throw new Exception("Failed to allocate temporary output file for dashpoint reroll.");
        }

        try {
            $cmd = $this->buildRerollCommand($origLat, $origLon, $maxRadiusKm, $tempFile);

            $output = [];
            $returnCode = 0;
            exec($cmd, $output, $returnCode);

            $fileContent = file_exists($tempFile) ? (file_get_contents($tempFile) ?: '') : '';
            $result = json_decode($fileContent, true);

            if ($returnCode !== 0 || !is_array($result) || ($result['status'] ?? '') !== 'success') {
                $outputLog = implode("\n", $output);
                $errMsg = (is_array($result) && !empty($result['message']))
                    ? $result['message']
                    : ($outputLog ?: 'Unknown Python script failure');
                error_log("Reroll script execution failed (exit code {$returnCode}): " . $errMsg);
                throw new Exception("Failed to relocate dashpoint on land: " . $errMsg);
            }

            return $result;
        } finally {
            if (file_exists($tempFile)) {
                unlink($tempFile);
            }
        }
    }
}
