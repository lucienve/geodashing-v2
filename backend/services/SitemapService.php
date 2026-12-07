<?php

/**
 * Sitemap Service
 *
 * Generates dynamic XML sitemaps exposing logged Dashpoints and game summaries
 * to search engine crawlers using query-parameter fallback URLs.
 */

declare(strict_types=1);

namespace App\Services;

use PDO;

/**
 * Class SitemapService
 *
 * Generates dynamic XML sitemaps exposing logged Dashpoints and game summaries
 * to search engine crawlers.
 */
class SitemapService
{
    /**
     * @var PDO The configured database connection.
     */
    private PDO $pdo;

    /**
     * @var string Base site URL used to build sitemap locations.
     */
    private string $baseUrl;

    /**
     * Constructor.
     *
     * @param PDO    $pdo     The PDO connection.
     * @param string $baseUrl Base site URL.
     */
    public function __construct(PDO $pdo, string $baseUrl = "https://www.geodashing.org")
    {
        $this->pdo = $pdo;
        $this->baseUrl = $baseUrl;
    }

    /**
     * Generates a fully formatted XML Sitemap string.
     * Includes static core pages, dynamic Dashpoint pages that have been logged,
     * and games with published summaries.
     *
     * @return string Raw XML Sitemap
     */
    public function generateSitemapXml(): string
    {
        $xml = new \XMLWriter();
        $xml->openMemory();
        $xml->setIndent(true);
        $xml->startDocument('1.0', 'UTF-8');
        $xml->startElement('urlset');
        $xml->writeAttribute('xmlns', 'http://www.sitemaps.org/schemas/sitemap/0.9');

        // Add core static application views
        $this->addStaticUrls($xml);

        // Fetch and add logged Dashpoints dynamically
        $dashpoints = $this->getLoggedDashpoints();
        foreach ($dashpoints as $dp) {
            $this->addUrl($xml, $this->baseUrl . "/?dashpoint=" . urlencode($dp['id']), $dp['lastmod']);
        }

        // Fetch and add Games with Summaries dynamically for SEO
        $gamesWithSummaries = $this->getGamesWithSummaries();
        foreach ($gamesWithSummaries as $game) {
            $this->addUrl($xml, $this->baseUrl . "/?summary=" . (int) $game['id'], $game['lastmod']);
        }

        $xml->endElement(); // urlset
        $xml->endDocument();

        return $xml->outputMemory();
    }

    /**
     * Internal helper to register the primary Single Page App views.
     *
     * @param \XMLWriter $xml XMLWriter instance.
     * @return void
     */
    private function addStaticUrls(\XMLWriter $xml): void
    {
        // Core roots
        $this->addUrl($xml, $this->baseUrl . "/");

        // Deep link equivalents for indexing the SPA states if Googlebot follows them
        // Note: To Googlebot these are query params, but we route them via hash.
        // We only explicitly output the query param fallback links to guarantee indexing.
        $this->addUrl($xml, $this->baseUrl . "/?page=about");
        $this->addUrl($xml, $this->baseUrl . "/?page=how-to");
        $this->addUrl($xml, $this->baseUrl . "/?page=contact");
    }

    /**
     * Injects a standard <url> block into the XML tree.
     *
     * @param \XMLWriter  $xml     XMLWriter instance.
     * @param string      $loc     Target URL location.
     * @param ?string     $lastmod Optional raw UTC timestamp for <lastmod>.
     * @return void
     */
    private function addUrl(\XMLWriter $xml, string $loc, ?string $lastmod = null): void
    {
        $xml->startElement('url');
        $xml->writeElement('loc', $loc);
        $formattedLastMod = $this->formatLastMod($lastmod);
        if ($formattedLastMod !== null) {
            $xml->writeElement('lastmod', $formattedLastMod);
        }
        $xml->endElement();
    }

    /**
     * Parses a raw UTC MySQL DATETIME string and formats it as ISO 8601 UTC.
     * Returns null for empty, invalid, or future timestamps.
     *
     * @param ?string $rawTimestamp Raw database timestamp.
     * @return ?string ISO 8601 UTC timestamp (Y-m-d\TH:i:s\Z) or null.
     */
    private function formatLastMod(?string $rawTimestamp): ?string
    {
        if ($rawTimestamp === null || trim($rawTimestamp) === '') {
            return null;
        }

        try {
            $utc = new \DateTimeZone('UTC');
            $dt = new \DateTimeImmutable(trim($rawTimestamp), $utc);
            $now = new \DateTimeImmutable('now', $utc);
            if ($dt > $now) {
                return null;
            }
            return $dt->setTimezone($utc)->format('Y-m-d\TH:i:s\Z');
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Retrieves all Dashpoints with at least one approved visit log and their latest modification timestamp.
     *
     * @return array<int, array{id: string, lastmod: ?string}> Distinct dashpoints ordered descending.
     */
    public function getLoggedDashpoints(): array
    {
        $stmt = $this->pdo->prepare("
            SELECT d.id, MAX(COALESCE(v.edited_at, v.reported_time)) AS lastmod
            FROM dashpoints d
            INNER JOIN visits v ON d.id = v.dashpoint_id
            WHERE v.status = 'approved'
            GROUP BY d.id
            ORDER BY d.id DESC
        ");
        $stmt->execute();

        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
        return array_map(
            static fn(array $row): array => [
                'id' => (string) $row['id'],
                'lastmod' => isset($row['lastmod']) ? (string) $row['lastmod'] : null,
            ],
            $rows
        );
    }

    /**
     * Retrieves all Game IDs that have a populated summary along with their end timestamp.
     *
     * @return array<int, array{id: int, lastmod: ?string}> Array of game records.
     */
    public function getGamesWithSummaries(): array
    {
        $stmt = $this->pdo->prepare("
            SELECT id, end_time AS lastmod
            FROM games
            WHERE summary IS NOT NULL AND summary != ''
            ORDER BY id DESC
        ");
        $stmt->execute();

        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];
        return array_map(
            static fn(array $row): array => [
                'id' => (int) $row['id'],
                'lastmod' => isset($row['lastmod']) ? (string) $row['lastmod'] : null,
            ],
            $rows
        );
    }
}
