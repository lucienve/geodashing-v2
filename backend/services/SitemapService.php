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
        $dashpoints = $this->getLoggedDashpointIds();
        foreach ($dashpoints as $dpId) {
            $this->addUrl($xml, $this->baseUrl . "/?dashpoint=" . urlencode($dpId), 'weekly', '0.6');
        }

        // Fetch and add Games with Summaries dynamically for SEO
        $gamesWithSummaries = $this->getGamesWithSummaries();
        foreach ($gamesWithSummaries as $gameId) {
            $this->addUrl($xml, $this->baseUrl . "/?summary=" . (int)$gameId, 'monthly', '0.7');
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
        $this->addUrl($xml, $this->baseUrl . "/", 'daily', '1.0');

        // Deep link equivalents for indexing the SPA states if Googlebot follows them
        // Note: To Googlebot these are query params, but we route them via hash.
        // We only explicitly output the query param fallback links to guarantee indexing.
        $this->addUrl($xml, $this->baseUrl . "/?page=about", 'monthly', '0.8');
        $this->addUrl($xml, $this->baseUrl . "/?page=how-to", 'monthly', '0.8');
        $this->addUrl($xml, $this->baseUrl . "/?page=contact", 'monthly', '0.5');
    }

    /**
     * Injects a standard <url> block into the XML tree.
     *
     * @param \XMLWriter $xml        XMLWriter instance.
     * @param string     $loc        Target URL location.
     * @param string     $changefreq Change frequency hint.
     * @param string     $priority   Relative priority value.
     * @return void
     */
    private function addUrl(\XMLWriter $xml, string $loc, string $changefreq, string $priority): void
    {
        $xml->startElement('url');
        $xml->writeElement('loc', $loc);
        $xml->writeElement('changefreq', $changefreq);
        $xml->writeElement('priority', $priority);
        $xml->endElement();
    }

    /**
     * Retrieves all Dashpoint IDs that have at least one approved visit log.
     *
     * @return array<int, string> Distinct dashpoint IDs ordered descending.
     */
    public function getLoggedDashpointIds(): array
    {
        $stmt = $this->pdo->prepare("
            SELECT DISTINCT d.id
            FROM dashpoints d
            INNER JOIN visits v ON d.id = v.dashpoint_id
            WHERE v.status = 'approved'
            ORDER BY d.id DESC
        ");
        $stmt->execute();

        return $stmt->fetchAll(PDO::FETCH_COLUMN);
    }

    /**
     * Retrieves all Game IDs that have a populated summary.
     *
     * @return array<int, int|string> Array of game IDs.
     */
    public function getGamesWithSummaries(): array
    {
        $stmt = $this->pdo->prepare("
            SELECT id
            FROM games
            WHERE summary IS NOT NULL AND summary != ''
            ORDER BY id DESC
        ");
        $stmt->execute();

        return $stmt->fetchAll(PDO::FETCH_COLUMN) ?: [];
    }
}
