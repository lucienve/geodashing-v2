<?php

declare(strict_types=1);

namespace App\Services;

use DateTimeImmutable;
use DateTimeZone;
use PDO;
use Throwable;

/**
 * SeoMetaService
 *
 * Resolves route-specific page titles, meta descriptions, and canonical URLs
 * for server-side head rendering of query-parameter SPA deep links.
 */
class SeoMetaService
{
    private const DEFAULT_TITLE = 'Geodashing V2 | The Global GPS Challenge';
    private const DEFAULT_DESCRIPTION =
        'A fun location-based scavenger hunt using randomized global dashpoints to explore the world.';
    private const DEFAULT_BASE_URL = 'https://www.geodashing.org';

    private const LEADERBOARD_TITLE = 'Leaderboard | Geodashing V2';
    private const LEADERBOARD_DESCRIPTION =
        'View monthly player rankings, scores, and end-of-game summaries for Geodashing V2.';

    /**
     * Static help page metadata indexed by `?page=` value.
     *
     * @var array<string, array{title: string, description: string}>
     */
    private const STATIC_PAGES = [
        'about' => [
            'title' => 'About Geodashing V2 | The Global GPS Challenge',
            'description' =>
                'Learn about Geodashing, the global GPS location-based scavenger hunt '
                . 'and outdoor sport revived as Geodashing V2.',
        ],
        'how-to' => [
            'title' => 'How to Play | Geodashing V2',
            'description' =>
                'Rules, GPS proximity scoring, safety guidelines, and instructions for playing Geodashing V2.',
        ],
        'contact' => [
            'title' => 'Contact | Geodashing V2',
            'description' =>
                'Get in touch with the Geodashing V2 administrators and community.',
        ],
    ];

    private ?PDO $db;
    private string $baseUrl;

    /**
     * Constructor.
     *
     * @param PDO|null $db      Optional database connection; null uses static fallbacks.
     * @param string   $baseUrl Canonical site origin used to construct canonical URLs.
     */
    public function __construct(?PDO $db = null, string $baseUrl = self::DEFAULT_BASE_URL)
    {
        $this->db = $db;
        $this->baseUrl = rtrim($baseUrl, '/');
    }

    /**
     * Determines whether resolving metadata for the given query parameters requires a database lookup.
     *
     * @param array<string, mixed> $query Query parameters (typically $_GET).
     * @return bool True if a DB-backed deep-link parameter is present and valid.
     */
    public static function requiresDatabase(array $query): bool
    {
        if (array_key_exists('dashpoint', $query)) {
            return self::readTrimmedString($query['dashpoint']) !== '';
        }

        if (array_key_exists('summary', $query)) {
            return self::parsePositiveInt($query['summary']) !== null;
        }

        if (array_key_exists('game', $query)) {
            return self::parsePositiveInt($query['game']) !== null;
        }

        if (array_key_exists('profile', $query)) {
            return self::readTrimmedString($query['profile']) !== '';
        }

        return false;
    }

    /**
     * Resolves title, meta description, and canonical URL for the given query parameters.
     *
     * @param array<string, mixed> $query Query parameters (typically $_GET).
     * @return array{title: string, description: string, canonical: string} Resolved SEO metadata.
     */
    public function resolve(array $query): array
    {
        if (array_key_exists('dashpoint', $query)) {
            $dpParam = self::readTrimmedString($query['dashpoint']);
            if ($dpParam !== '') {
                return $this->resolveDashpoint($dpParam);
            }
            return $this->defaultMetadata();
        }

        if (array_key_exists('summary', $query)) {
            $summaryId = self::parsePositiveInt($query['summary']);
            if ($summaryId !== null) {
                return $this->resolveSummary($summaryId);
            }
            return [
                'title' => self::LEADERBOARD_TITLE,
                'description' => self::LEADERBOARD_DESCRIPTION,
                'canonical' => $this->baseUrl . '/',
            ];
        }

        if (array_key_exists('game', $query)) {
            $gameId = self::parsePositiveInt($query['game']);
            if ($gameId !== null) {
                return $this->resolveGame($gameId);
            }
            return [
                'title' => self::LEADERBOARD_TITLE,
                'description' => self::LEADERBOARD_DESCRIPTION,
                'canonical' => $this->baseUrl . '/',
            ];
        }

        if (array_key_exists('profile', $query)) {
            $profileParam = self::readTrimmedString($query['profile']);
            if ($profileParam !== '') {
                return $this->resolveProfile($profileParam);
            }
            return $this->defaultMetadata();
        }

        if (array_key_exists('page', $query)) {
            $page = self::readTrimmedString($query['page']);
            if (isset(self::STATIC_PAGES[$page])) {
                return [
                    'title' => self::STATIC_PAGES[$page]['title'],
                    'description' => self::STATIC_PAGES[$page]['description'],
                    'canonical' => $this->baseUrl . '/?page=' . $page,
                ];
            }
        }

        return $this->defaultMetadata();
    }

    /**
     * Resolves metadata for a `?dashpoint=<id>` deep link.
     *
     * @param string $dpParam Trimmed dashpoint ID from query string.
     * @return array{title: string, description: string, canonical: string}
     */
    private function resolveDashpoint(string $dpParam): array
    {
        $fallback = [
            'title' => sprintf('%s Dashpoint | Geodashing V2', $dpParam),
            'description' => sprintf(
                'View coordinates, history, and player visit logs for Geodashing dashpoint %s.',
                $dpParam
            ),
            'canonical' => $this->baseUrl . '/?dashpoint=' . rawurlencode($dpParam),
        ];

        if ($this->db === null) {
            return $fallback;
        }

        try {
            $stmt = $this->db->prepare(
                "SELECT d.id, ST_Latitude(d.location) AS lat, ST_Longitude(d.location) AS lon,
                        (SELECT COUNT(*) FROM visits v
                         WHERE v.dashpoint_id = d.id AND v.status = 'approved') AS visit_count,
                        (SELECT v2.notes FROM visits v2
                         WHERE v2.dashpoint_id = d.id AND v2.status = 'approved'
                         ORDER BY v2.reported_time ASC LIMIT 1) AS first_note
                 FROM dashpoints d
                 WHERE d.id = :id
                 LIMIT 1"
            );
            $stmt->execute(['id' => $dpParam]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);

            if (!is_array($row)) {
                return $fallback;
            }

            $id = (string) $row['id'];
            $visitCount = (int) ($row['visit_count'] ?? 0);
            $visitLabel = $visitCount === 1 ? 'Visit' : 'Visits';
            $coordSummary = sprintf(
                'Dashpoint %s at %.5F, %.5F (%d %s).',
                $id,
                (float) $row['lat'],
                (float) $row['lon'],
                $visitCount,
                strtolower($visitLabel)
            );

            $noteExcerpt = '';
            $cleanedNote = $this->normalizeText((string) ($row['first_note'] ?? ''));
            if ($cleanedNote !== '') {
                $noteExcerpt = mb_strlen($cleanedNote, 'UTF-8') > 100
                    ? ' ' . mb_substr($cleanedNote, 0, 97, 'UTF-8') . '...'
                    : ' ' . $cleanedNote;
            }

            return [
                'title' => sprintf('%s Dashpoint (%d %s) | Geodashing V2', $id, $visitCount, $visitLabel),
                'description' => mb_substr($coordSummary . $noteExcerpt, 0, 160, 'UTF-8'),
                'canonical' => $this->baseUrl . '/?dashpoint=' . rawurlencode($id),
            ];
        } catch (Throwable $e) {
            error_log('SeoMetaService dashpoint lookup error: ' . $e->getMessage());
            return $fallback;
        }
    }

    /**
     * Resolves metadata for a `?summary=<id>` deep link.
     *
     * @param int $summaryId Positive game ID.
     * @return array{title: string, description: string, canonical: string}
     */
    private function resolveSummary(int $summaryId): array
    {
        $canonical = $this->baseUrl . '/?summary=' . $summaryId;
        $fallback = [
            'title' => sprintf('Game %d Summary | Geodashing V2', $summaryId),
            'description' => sprintf('End-of-game summary for Geodashing Game %d.', $summaryId),
            'canonical' => $canonical,
        ];

        if ($this->db === null) {
            return $fallback;
        }

        try {
            $stmt = $this->db->prepare(
                'SELECT id, title, start_time, summary FROM games WHERE id = :id LIMIT 1'
            );
            $stmt->execute(['id' => $summaryId]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);

            if (!is_array($row)) {
                return $fallback;
            }

            $summaryHtml = trim((string) ($row['summary'] ?? ''));
            if ($summaryHtml === '') {
                return $this->formatGameMetadata($summaryId, $row, $canonical);
            }

            $monthYear = $this->formatMonthYear($row['start_time'] ?? null);
            $plain = $this->normalizeText(
                html_entity_decode(strip_tags($summaryHtml), ENT_QUOTES | ENT_HTML5, 'UTF-8')
            );
            $description = $plain !== ''
                ? (mb_strlen($plain, 'UTF-8') > 155
                    ? mb_substr($plain, 0, 152, 'UTF-8') . '...'
                    : $plain)
                : sprintf('End-of-game summary for Geodashing Game %d.', $summaryId);

            $title = $monthYear !== ''
                ? sprintf('%s Game %d Summary | Geodashing V2', $monthYear, $summaryId)
                : sprintf('Game %d Summary | Geodashing V2', $summaryId);

            return [
                'title' => $title,
                'description' => $description,
                'canonical' => $canonical,
            ];
        } catch (Throwable $e) {
            error_log('SeoMetaService summary lookup error: ' . $e->getMessage());
            return $fallback;
        }
    }

    /**
     * Resolves metadata for a `?game=<id>` deep link.
     *
     * @param int $gameId Positive game ID.
     * @return array{title: string, description: string, canonical: string}
     */
    private function resolveGame(int $gameId): array
    {
        $canonical = $this->baseUrl . '/?game=' . $gameId;
        $fallback = [
            'title' => self::LEADERBOARD_TITLE,
            'description' => self::LEADERBOARD_DESCRIPTION,
            'canonical' => $canonical,
        ];

        if ($this->db === null) {
            return $fallback;
        }

        try {
            $stmt = $this->db->prepare(
                'SELECT id, title, start_time FROM games WHERE id = :id LIMIT 1'
            );
            $stmt->execute(['id' => $gameId]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);

            if (!is_array($row)) {
                return $fallback;
            }

            return $this->formatGameMetadata($gameId, $row, $canonical);
        } catch (Throwable $e) {
            error_log('SeoMetaService game lookup error: ' . $e->getMessage());
            return $fallback;
        }
    }

    /**
     * Resolves metadata for a `?profile=<username>` deep link.
     *
     * @param string $profileParam Trimmed player username from query string.
     * @return array{title: string, description: string, canonical: string}
     */
    private function resolveProfile(string $profileParam): array
    {
        $fallback = [
            'title' => sprintf('%s — Player Profile | Geodashing V2', $profileParam),
            'description' => sprintf(
                'View Geodashing V2 player profile, lifetime score, and dashpoint visit logs for %s.',
                $profileParam
            ),
            'canonical' => $this->baseUrl . '/?profile=' . rawurlencode($profileParam),
        ];

        if ($this->db === null) {
            return $fallback;
        }

        try {
            $stmt = $this->db->prepare(
                "SELECT u.username,
                        COALESCE(SUM(v.score_awarded), 0) AS lifetime_score,
                        COUNT(v.id) AS total_finds
                 FROM users u
                 LEFT JOIN visits v ON v.user_id = u.id AND v.status = 'approved'
                 WHERE u.username = :username
                 GROUP BY u.id, u.username
                 LIMIT 1"
            );
            $stmt->execute(['username' => $profileParam]);
            $row = $stmt->fetch(PDO::FETCH_ASSOC);

            if (!is_array($row)) {
                return $fallback;
            }

            $username = (string) $row['username'];
            $lifetimeScore = (int) ($row['lifetime_score'] ?? 0);
            $totalFinds = (int) ($row['total_finds'] ?? 0);

            return [
                'title' => sprintf('%s — Player Profile | Geodashing V2', $username),
                'description' => sprintf(
                    'Geodashing profile for %s: %d points across %d logged dashpoints.',
                    $username,
                    $lifetimeScore,
                    $totalFinds
                ),
                'canonical' => $this->baseUrl . '/?profile=' . rawurlencode($username),
            ];
        } catch (Throwable $e) {
            error_log('SeoMetaService profile lookup error: ' . $e->getMessage());
            return $fallback;
        }
    }

    /**
     * Formats leaderboard title and description from a game database row.
     *
     * @param int                  $gameId    Game ID.
     * @param array<string, mixed> $row       Game record row.
     * @param string               $canonical Canonical URL to return.
     * @return array{title: string, description: string, canonical: string}
     */
    private function formatGameMetadata(int $gameId, array $row, string $canonical): array
    {
        $monthYear = $this->formatMonthYear($row['start_time'] ?? null);
        $gameTitle = trim((string) ($row['title'] ?? ''));
        $titleSuffix = $gameTitle !== '' ? ': ' . $gameTitle : '';

        return [
            'title' => sprintf('Game %d (%s) Leaderboard | Geodashing V2', $gameId, $monthYear),
            'description' => sprintf(
                'Player rankings and dashpoint scores for Geodashing Game %d%s (%s).',
                $gameId,
                $titleSuffix,
                $monthYear
            ),
            'canonical' => $canonical,
        ];
    }

    /**
     * Formats a database UTC timestamp into `M Y` (e.g., `Oct 2026`).
     *
     * @param mixed $startTime Raw timestamp value.
     * @return string Formatted month and year, or empty string if invalid.
     */
    private function formatMonthYear(mixed $startTime): string
    {
        $raw = self::readTrimmedString($startTime);
        if ($raw === '') {
            return '';
        }

        try {
            $dt = new DateTimeImmutable($raw, new DateTimeZone('UTC'));
            return $dt->format('M Y');
        } catch (Throwable) {
            return '';
        }
    }

    /**
     * Collapses consecutive whitespace (including non-breaking spaces) and trims the string.
     *
     * @param string $text Raw text.
     * @return string Normalized single-line text.
     */
    private function normalizeText(string $text): string
    {
        $collapsed = preg_replace('/[\s\x{00A0}]+/u', ' ', $text);
        return trim($collapsed ?? $text);
    }

    /**
     * Returns the default home metadata array.
     *
     * @return array{title: string, description: string, canonical: string}
     */
    private function defaultMetadata(): array
    {
        return [
            'title' => self::DEFAULT_TITLE,
            'description' => self::DEFAULT_DESCRIPTION,
            'canonical' => $this->baseUrl . '/',
        ];
    }

    /**
     * Safely extracts a trimmed string from scalar query input.
     *
     * @param mixed $value Raw query value.
     * @return string Trimmed string, or empty string if non-scalar.
     */
    private static function readTrimmedString(mixed $value): string
    {
        if (is_string($value)) {
            return trim($value);
        }
        if (is_int($value)) {
            return (string) $value;
        }
        return '';
    }

    /**
     * Parses a strictly positive integer from query input.
     *
     * @param mixed $value Raw query value.
     * @return int|null Positive integer, or null if invalid or non-positive.
     */
    private static function parsePositiveInt(mixed $value): ?int
    {
        if (is_int($value)) {
            return $value > 0 ? $value : null;
        }
        if (!is_string($value)) {
            return null;
        }
        $trimmed = trim($value);
        if ($trimmed === '') {
            return null;
        }
        $parsed = filter_var($trimmed, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
        return is_int($parsed) ? $parsed : null;
    }
}
