<?php

declare(strict_types=1);

namespace App\Services;

use PDO;
use PDOException;

/**
 * Class ReportService
 *
 * Encapsulates the core business logic required to validate proximity
 * and persist Dashpoint visits, designed to allow for PHPUnit testing.
 */
class ReportService
{
    use MailerTrait;

    /**
     * @var PDO The configured database connection.
     */
    private PDO $db;

    /**
     * @var GeoContextService Geographic contextualization service.
     */
    private GeoContextService $geoService;

    /**
     * @var ProfileService Player profile and stats service.
     */
    private ProfileService $profileService;

    /**
     * Constructor.
     *
     * @param PDO $db The PDO connection instance.
     * @param GeoContextService|null $geoService Optional injected GeoContextService for testing.
     * @param ProfileService|null $profileService Optional injected ProfileService for testing.
     */
    public function __construct(PDO $db, ?GeoContextService $geoService = null, ?ProfileService $profileService = null)
    {
        $this->db = $db;
        if ($geoService === null) {
            $configPath = __DIR__ . '/../config.ini';
            $config = (file_exists($configPath) && is_readable($configPath))
                ? (parse_ini_file($configPath) ?: [])
                : [];
            $apiKey = $config['GOOGLE_MAPS_API_KEY'] ?? '';
            $defaultMapsUrl = (getenv('APP_ENV') === 'testing')
                ? 'http://127.0.0.1:8081/api/mock_maps.php?'
                : 'https://maps.googleapis.com';
            $apiBaseUrl = $config['GOOGLE_MAPS_API_BASE_URL'] ?? $defaultMapsUrl;
            $this->geoService = new GeoContextService($this->db, $apiKey, $apiBaseUrl);
        } else {
            $this->geoService = $geoService;
        }
        $this->profileService = $profileService ?? new ProfileService($this->db);
    }

    /**
     * Processes a user's location claim against a specific Dashpoint.
     *
     * @param int|string  $userId        The ID of the user submitting the visit.
     * @param string      $dashpointId   The unique ID target Dashpoint.
     * @param float       $lat           The user's reported latitude.
     * @param float       $lon           The user's reported longitude.
     * @param bool        $isAttempt     Whether this is logged as a 0-point attempt.
     * @param string|null $notes         Optional narrative submitted by the user.
     * @param string|null $photosJson    Optional pre-compiled JSON string array of valid GCS image paths.
     * @param bool        $suppressEmail Optional boolean to bypass the initial email notification.
     *
     * @return array<string, mixed> Associative array containing the JSON-ready API response.
     * @throws PDOException If the database connection fails.
     */
    public function processVisit(
        int|string $userId,
        string $dashpointId,
        float $lat,
        float $lon,
        bool $isAttempt = false,
        ?string $notes = null,
        ?string $photosJson = null,
        bool $suppressEmail = false
    ): array {
        $userStmt = $this->db->prepare("SELECT is_verified FROM users WHERE id = :user_id LIMIT 1");
        $userStmt->execute([':user_id' => $userId]);
        $userCheck = $userStmt->fetch(PDO::FETCH_ASSOC);

        if (!$userCheck || $userCheck['is_verified'] == 0) {
            return [
                "status" => "error",
                "message" => "Account not verified. Please check your email "
                    . "to activate your account before logging Dashpoints."
            ];
        }

        // 1. Proximity calculation utilizing MySQL ST_Distance_Sphere
        $wkt = sprintf("POINT(%F %F)", $lat, $lon);

        $distStmt = $this->db->prepare("
            SELECT
                ST_Distance_Sphere(d.location, ST_GeomFromText(:wkt, 4326)) AS distance_meters,
                g.is_active,
                g.id AS game_id,
                ST_Latitude(d.location) as dp_lat,
                ST_Longitude(d.location) as dp_lon,
                d.country_code,
                d.state_province,
                d.elevation
            FROM dashpoints d
            JOIN games g ON d.game_id = g.id
            WHERE d.id = :id
            LIMIT 1
        ");
        $distStmt->execute([':wkt' => $wkt, ':id' => $dashpointId]);
        $result = $distStmt->fetch(PDO::FETCH_ASSOC);

        if (!$result) {
            return ["status" => "error", "message" => "Invalid Dashpoint ID."];
        }

        if (!$result['is_active']) {
            return ["status" => "error", "message" => "Target dashpoint belongs to an inactive game."];
        }

        $distance = (int) round($result['distance_meters']);
        $dpLat = (float) $result['dp_lat'];
        $dpLon = (float) $result['dp_lon'];
        $dpCountry = $result['country_code'] ?? '';
        $dpState = $result['state_province'] ?? '';
        $dpElevation = $result['elevation'] !== null ? (float) $result['elevation'] : null;

        // Fetch and cache elevation if missing
        if ($dpElevation === null) {
            $fetchedElevation = $this->geoService->getElevation($dpLat, $dpLon);
            if ($fetchedElevation !== null) {
                $dpElevation = $fetchedElevation;
                $elevStmt = $this->db->prepare("UPDATE dashpoints SET elevation = :elev WHERE id = :id");
                $elevStmt->execute([':elev' => $dpElevation, ':id' => $dashpointId]);
            }
        }

        // 2. Enforce the classic 100-meter proximity rule (bypass if it's an attempt)
        if (!$isAttempt && $distance > 100) {
            return [
                "status" => "error",
                "message" => "Visit rejected. You must be within 100 meters to claim this point. "
                    . "Calculated distance: {$distance}m."
            ];
        }

        // 3. Verify user hasn't already claimed a successful visit for this dashpoint
        $checkStmt = $this->db->prepare(
            "SELECT id FROM visits "
            . "WHERE user_id = :uid AND dashpoint_id = :dpid AND is_attempt = FALSE LIMIT 1"
        );
        $checkStmt->execute([':uid' => $userId, ':dpid' => $dashpointId]);
        if (!$isAttempt && $checkStmt->fetch()) {
            return ["status" => "error", "message" => "You have already claimed this dashpoint."];
        }

        // 4. Historic team snapshot mechanics
        $teamStmt = $this->db->prepare("SELECT team_id FROM team_members WHERE user_id = :uid LIMIT 1");
        $teamStmt->execute([':uid' => $userId]);
        $teamRow = $teamStmt->fetch(PDO::FETCH_ASSOC);
        $teamId = $teamRow ? $teamRow['team_id'] : null;

        // 5. Real-time local calendar-day scoring assessment
        // Calculate the timezone offset based on the dashpoint's coordinates.
        $tzOffsetSeconds = $this->geoService->getTimezoneOffset($dpLat, $dpLon);

        // Do not count attempts when determining the sequence of claims.
        // We shift the database UTC timestamps by the local offset to determine the true "day" boundary.
        // We only count claims that occurred strictly before the current local day.
        // This ensures all users visiting on the same calendar day share the same score determined at midnight:
        // - 0 previous claims before today: 3 points (first claim and any same-day finds)
        // - 1 previous claim before today: 2 points (second claim)
        // - 2+ previous claims before today: 1 point (subsequent claims)
        $scoreCheckStmt = $this->db->prepare("
            SELECT COUNT(id) AS previous_claims
            FROM visits
            WHERE dashpoint_id = :dpid
              AND is_attempt = FALSE
              AND DATE(DATE_ADD(reported_time, INTERVAL :tz_offset_1 SECOND))
                  < DATE(DATE_ADD(CURRENT_TIMESTAMP, INTERVAL :tz_offset_2 SECOND))
        ");
        $scoreCheckStmt->execute([
            ':dpid' => $dashpointId,
            ':tz_offset_1' => $tzOffsetSeconds,
            ':tz_offset_2' => $tzOffsetSeconds
        ]);
        $previousClaims = (int) $scoreCheckStmt->fetch(PDO::FETCH_ASSOC)['previous_claims'];

        $scoreAwarded = 1; // Default minimum score for latecomers (2+ previous claims)
        if ($isAttempt) {
            $scoreAwarded = 0;
        } elseif ($previousClaims === 0) {
            $scoreAwarded = 3; // First claim (and all same-day finds)
        } elseif ($previousClaims === 1) {
            $scoreAwarded = 2; // Second claim
        }

        $gameId = (int) $result['game_id'];

        // 6. Fetch player mail statistics before insert (gets hunts counts before this visit)
        $stats = $this->profileService->getPlayerMailStats((int) $userId, $gameId);
        $previousHuntsAllGames = $stats['previous_hunts_all_games'];
        $previousHuntsGame = $stats['previous_hunts_game'];

        // 7. Log the visit and calculated score alongside bounded JSON image metadata
        $insertStmt = $this->db->prepare("
            INSERT INTO visits (
                dashpoint_id, user_id, team_id, reported_location,
                distance_meters, score_awarded, is_attempt, notes, photos
            )
            VALUES (
                :dpid, :uid, :tid, ST_GeomFromText(:wkt, 4326),
                :dist, :score, :is_attempt, :notes, :photos
            )
        ");

        $insertStmt->execute([
            ':dpid' => $dashpointId,
            ':uid' => $userId,
            ':tid' => $teamId,
            ':wkt' => $wkt,
            ':dist' => $distance,
            ':score' => $scoreAwarded,
            ':is_attempt' => $isAttempt ? 1 : 0,
            ':notes' => $notes,
            ':photos' => $photosJson
        ]);

        $userStmt = $this->db->prepare("SELECT username, allow_reactions FROM users WHERE id = :uid LIMIT 1");
        $userStmt->execute([':uid' => $userId]);
        $userRow = $userStmt->fetch(PDO::FETCH_ASSOC);
        $username = $userRow ? $userRow['username'] : 'Unknown User';
        $allowReactions = (bool) ($userRow['allow_reactions'] ?? true);

        // Calculate updated scores (which now include the newly inserted visit)
        $totalPointsAllGames = $stats['total_points_all_games'] + $scoreAwarded;
        $totalPointsGame = $stats['total_points_game'] + $scoreAwarded;

        $geoContext = $this->geoService->getDashpointContext($dpLat, $dpLon, $dashpointId);

        // Calculate extremes if valid province is set AND it was a successful claim (not an attempt)
        if (!$isAttempt && !empty($dpState) && !empty($dpCountry)) {
            $visitYear = (int) date('Y');
            $extremeAnnotations = $this->geoService->evaluateAndGetExtremeAnnotations(
                $dashpointId,
                $dpLat,
                $dpLon,
                $dpElevation,
                $dpState,
                $dpCountry,
                $visitYear
            );
            if (!empty($extremeAnnotations)) {
                $geoContext .= $extremeAnnotations;
            }
        }

        if (!$suppressEmail) {
            $this->sendVisitReportEmail(
                $username,
                $dashpointId,
                $distance,
                $scoreAwarded,
                $totalPointsAllGames,
                $totalPointsGame,
                $isAttempt,
                $notes,
                $photosJson,
                $previousHuntsAllGames,
                $previousHuntsGame,
                $geoContext,
                allowReactions: $allowReactions
            );
        }

        $action = $isAttempt ? "Attempt logged" : "Dashpoint successfully claimed";
        $pointsMessage = $isAttempt ? "This attempt earned 0 points." : "You earned {$scoreAwarded} points.";

        return [
            "status" => "success",
            "message" => "{$action}. {$pointsMessage}",
            "distance" => $distance,
            "points" => $scoreAwarded
        ];
    }
}
