<?php

declare(strict_types=1);

namespace App\Services;

use InvalidArgumentException;
use PDO;

/**
 * TagService
 *
 * Manages private player-specific dashpoint tags
 * and game state validation (active/preview allowed, past games read-only).
 */
class TagService
{
    /**
     * Allowed preset color and shape pairs (Palette Option 1: Google Maps Categories).
     *
     * @var array<int, array{color: string, shape: string, name: string}>
     */
    public const array ALLOWED_TAGS = [
        ['color' => '#1a73e8', 'shape' => 'star', 'name' => 'Blue Star'],
        ['color' => '#8e24aa', 'shape' => 'diamond', 'name' => 'Purple Diamond'],
        ['color' => '#e64a19', 'shape' => 'triangle', 'name' => 'Orange Triangle'],
        ['color' => '#d81b60', 'shape' => 'square', 'name' => 'Magenta Square']
    ];

    /**
     * @var PDO The configured database connection.
     */
    private PDO $db;

    /**
     * Constructor.
     *
     * @param PDO $db Database connection.
     */
    public function __construct(PDO $db)
    {
        $this->db = $db;
    }

    /**
     * Retrieves all private tags for a specific user and game as an associative dictionary.
     *
     * @param int $userId The ID of the authenticated user.
     * @param int $gameId The ID of the target game.
     * @return array<string, array{color: string, shape: string, lat: float, lon: float}>
     *         Map of dashpoint_id => details.
     */
    public function getTagsForUserAndGame(int $userId, int $gameId): array
    {
        $stmt = $this->db->prepare(
            "SELECT udt.dashpoint_id, udt.color_code, udt.shape,
                    ST_Latitude(d.location) AS lat, ST_Longitude(d.location) AS lon
             FROM user_dashpoint_tags udt
             JOIN dashpoints d ON udt.dashpoint_id = d.id
             WHERE udt.user_id = :user_id AND d.game_id = :game_id
             ORDER BY udt.dashpoint_id ASC"
        );
        $stmt->execute([
            'user_id' => $userId,
            'game_id' => $gameId
        ]);

        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
        $tags = [];

        foreach ($rows as $row) {
            $tags[$row['dashpoint_id']] = [
                'color' => $row['color_code'],
                'shape' => $row['shape'],
                'lat' => (float) $row['lat'],
                'lon' => (float) $row['lon']
            ];
        }

        return $tags;
    }

    /**
     * Generates a deterministic, stable HTTP ETag for a set of tags.
     *
     * @param array<string, array{color: string, shape: string, lat?: float, lon?: float}> $tags
     *        Map of dashpoint_id => details.
     * @return string Quoted MD5 checksum string suitable for the ETag header.
     */
    public static function generateETag(array $tags): string
    {
        ksort($tags);
        return '"' . md5((string) json_encode($tags)) . '"';
    }

    /**
     * Sets or updates a private tag on a dashpoint for a user.
     *
     * @param int $userId The user ID.
     * @param string $dashpointId The dashpoint identifier.
     * @param string $colorCode The hex color code.
     * @param string $shape The shape identifier.
     * @return array{status: string, dashpoint_id: string, color: string, shape: string, lat: float, lon: float}
     *         Result details.
     * @throws InvalidArgumentException When inputs are invalid or game is completed.
     */
    public function setTag(int $userId, string $dashpointId, string $colorCode, string $shape): array
    {
        $colorCode = strtolower(trim($colorCode));
        $shape = strtolower(trim($shape));

        if (!$this->isValidTag($colorCode, $shape)) {
            throw new InvalidArgumentException("Invalid color code or shape specified.");
        }

        $coords = $this->assertDashpointModifiable($dashpointId);

        $stmt = $this->db->prepare(
            "INSERT INTO user_dashpoint_tags (user_id, dashpoint_id, color_code, shape)
             VALUES (:user_id, :dashpoint_id, :color_code, :shape)
             ON DUPLICATE KEY UPDATE 
                color_code = VALUES(color_code), 
                shape = VALUES(shape),
                updated_at = CURRENT_TIMESTAMP"
        );
        $stmt->execute([
            'user_id' => $userId,
            'dashpoint_id' => $dashpointId,
            'color_code' => $colorCode,
            'shape' => $shape
        ]);

        return [
            'status' => 'success',
            'dashpoint_id' => $dashpointId,
            'color' => $colorCode,
            'shape' => $shape,
            'lat' => $coords['lat'],
            'lon' => $coords['lon']
        ];
    }

    /**
     * Removes a private tag from a dashpoint for a user.
     *
     * @param int $userId The user ID.
     * @param string $dashpointId The dashpoint identifier.
     * @return bool True if deleted successfully.
     * @throws InvalidArgumentException When game is completed or dashpoint not found.
     */
    public function deleteTag(int $userId, string $dashpointId): bool
    {
        $this->assertDashpointModifiable($dashpointId);

        $stmt = $this->db->prepare(
            "DELETE FROM user_dashpoint_tags 
             WHERE user_id = :user_id AND dashpoint_id = :dashpoint_id"
        );
        $stmt->execute([
            'user_id' => $userId,
            'dashpoint_id' => $dashpointId
        ]);

        return true;
    }

    /**
     * Purges all user tags for a given dashpoint.
     * Note: RerollService deletes tags inline within its transaction.
     *
     * @param string $dashpointId The dashpoint identifier.
     * @return int Number of deleted rows.
     */
    public function purgeTagsForDashpoint(string $dashpointId): int
    {
        $stmt = $this->db->prepare(
            "DELETE FROM user_dashpoint_tags WHERE dashpoint_id = :dashpoint_id"
        );
        $stmt->execute(['dashpoint_id' => $dashpointId]);

        return $stmt->rowCount();
    }

    /**
     * Resolves the canonical human-readable label for an allowed color/shape pair.
     *
     * @param string $color The hex color code.
     * @param string $shape The shape identifier.
     * @return string|null The canonical tag label, or null if not recognized.
     */
    public static function getTagLabel(string $color, string $shape): ?string
    {
        $normalizedColor = strtolower(trim($color));
        $normalizedShape = strtolower(trim($shape));

        foreach (self::ALLOWED_TAGS as $allowed) {
            if ($allowed['color'] === $normalizedColor && $allowed['shape'] === $normalizedShape) {
                return $allowed['name'];
            }
        }

        return null;
    }

    /**
     * Verifies that the tag color and shape match one of the allowed presets.
     *
     * @param string $color The hex color.
     * @param string $shape The shape name.
     * @return bool True if valid.
     */
    private function isValidTag(string $color, string $shape): bool
    {
        return self::getTagLabel($color, $shape) !== null;
    }

    /**
     * Asserts that a dashpoint exists and belongs to an active or preview game.
     * Rejects modifications for completed past games.
     *
     * @param string $dashpointId The dashpoint identifier.
     * @return array{lat: float, lon: float} The coordinates of the dashpoint.
     * @throws InvalidArgumentException If dashpoint is not found or belongs to a past game.
     */
    private function assertDashpointModifiable(string $dashpointId): array
    {
        $stmt = $this->db->prepare(
            "SELECT d.id, g.is_active, g.start_time,
                    ST_Latitude(d.location) AS lat, ST_Longitude(d.location) AS lon
             FROM dashpoints d
             JOIN games g ON d.game_id = g.id
             WHERE d.id = :dashpoint_id"
        );
        $stmt->execute(['dashpoint_id' => $dashpointId]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC);

        if (!$row) {
            throw new InvalidArgumentException("Dashpoint not found.");
        }

        $isActive = (bool) ($row['is_active'] ?? false);
        $startTime = isset($row['start_time']) ? strtotime((string) $row['start_time']) : 0;
        $isPast = (!$isActive && $startTime <= time());

        if ($isPast) {
            throw new InvalidArgumentException("Tags cannot be modified for completed games.");
        }

        return [
            'lat' => (float) $row['lat'],
            'lon' => (float) $row['lon']
        ];
    }
}
