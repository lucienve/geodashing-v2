<?php

declare(strict_types=1);

namespace App\Tests;

use App\Services\SitemapService;
use DOMDocument;
use PDO;
use PDOStatement;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

/**
 * SitemapServiceTest
 *
 * Verifies SitemapService XML generation and database query hydration.
 */
#[CoversClass(SitemapService::class)]
class SitemapServiceTest extends TestCase
{
    /**
     * @var PDO&MockObject
     */
    private PDO $pdoMock;

    /**
     * @var SitemapService
     */
    private SitemapService $sitemapService;

    /**
     * Sets up the test fixtures.
     */
    #[\Override]
    protected function setUp(): void
    {
        $this->pdoMock = $this->createMock(PDO::class);
        $this->sitemapService = new SitemapService($this->pdoMock, "http://test.local");
    }

    #[Test]
    public function testGetLoggedDashpointsReturnsApprovedVisitsWithLastMod(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetchAll')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                ['id' => 'GD001-AAAA', 'lastmod' => '2026-05-10 14:30:00'],
            ]);

        $this->pdoMock->expects($this->once())
            ->method('prepare')
            ->willReturn($stmtMock);

        $dashpoints = $this->sitemapService->getLoggedDashpoints();

        $this->assertCount(1, $dashpoints);
        $this->assertSame('GD001-AAAA', $dashpoints[0]['id']);
        $this->assertSame('2026-05-10 14:30:00', $dashpoints[0]['lastmod']);
    }

    #[Test]
    public function testGenerateSitemapXmlOutputsValidXmlStructure(): void
    {
        $stmtMock1 = $this->createMock(PDOStatement::class);
        $stmtMock1->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock1->expects($this->once())
            ->method('fetchAll')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                ['id' => 'GD001-AAAA', 'lastmod' => '2026-05-10 14:30:00'],
            ]);

        $stmtMock2 = $this->createMock(PDOStatement::class);
        $stmtMock2->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock2->expects($this->once())
            ->method('fetchAll')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                ['id' => 15, 'lastmod' => '2026-05-01 00:00:00'],
            ]);

        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($stmtMock1, $stmtMock2);

        $xml = $this->sitemapService->generateSitemapXml();

        // Validate raw structure
        $this->assertStringContainsString('<?xml version="1.0" encoding="UTF-8"?>', $xml);
        $this->assertStringContainsString('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', $xml);

        // Validate ignored Google sitemap tags are omitted
        $this->assertStringNotContainsString('<changefreq>', $xml);
        $this->assertStringNotContainsString('<priority>', $xml);

        // Validate static help pages and core root
        $this->assertStringContainsString('<loc>http://test.local/</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?page=about</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?page=how-to</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?page=contact</loc>', $xml);

        // Validate dynamic injection with ISO 8601 UTC lastmod
        $this->assertStringContainsString('<loc>http://test.local/?dashpoint=GD001-AAAA</loc>', $xml);
        $this->assertStringContainsString('<lastmod>2026-05-10T14:30:00Z</lastmod>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?summary=15</loc>', $xml);
        $this->assertStringContainsString('<lastmod>2026-05-01T00:00:00Z</lastmod>', $xml);

        // Ensure valid XML parse and verify static URLs omit <lastmod>
        $dom = new DOMDocument();
        $this->assertTrue($dom->loadXML($xml));
        $urlNodes = $dom->getElementsByTagName('url');
        $this->assertSame(6, $urlNodes->length);
        for ($i = 0; $i < 4; $i++) {
            $urlItem = $urlNodes->item($i);
            $this->assertNotNull($urlItem);
            $this->assertSame(0, $urlItem->getElementsByTagName('lastmod')->length);
        }
    }

    #[Test]
    public function testGenerateSitemapXmlOmitsInvalidEmptyNullAndFutureLastMod(): void
    {
        $stmtMock1 = $this->createMock(PDOStatement::class);
        $stmtMock1->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock1->method('fetchAll')->willReturn([
            ['id' => 'GD001-NULL', 'lastmod' => null],
            ['id' => 'GD001-EMPTY', 'lastmod' => '   '],
            ['id' => 'GD001-BAD', 'lastmod' => 'not-a-timestamp'],
            ['id' => 'GD001-FUTURE', 'lastmod' => '2099-01-01 00:00:00'],
        ]);

        $stmtMock2 = $this->createMock(PDOStatement::class);
        $stmtMock2->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock2->method('fetchAll')->willReturn([
            ['id' => 99, 'lastmod' => '2099-12-31 23:59:59'],
        ]);

        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($stmtMock1, $stmtMock2);

        $xml = $this->sitemapService->generateSitemapXml();

        $this->assertStringContainsString('<loc>http://test.local/?dashpoint=GD001-NULL</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?dashpoint=GD001-EMPTY</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?dashpoint=GD001-BAD</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?dashpoint=GD001-FUTURE</loc>', $xml);
        $this->assertStringContainsString('<loc>http://test.local/?summary=99</loc>', $xml);
        $this->assertStringNotContainsString('<lastmod>', $xml);
    }

    #[Test]
    public function testGetGamesWithSummariesReturnsIdsAndLastMod(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetchAll')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                ['id' => 15, 'lastmod' => '2026-05-01 00:00:00'],
                ['id' => 12, 'lastmod' => '2026-02-01 00:00:00'],
            ]);

        $this->pdoMock->expects($this->once())
            ->method('prepare')
            ->with($this->stringContains("summary IS NOT NULL AND summary != ''"))
            ->willReturn($stmtMock);

        $result = $this->sitemapService->getGamesWithSummaries();

        $this->assertCount(2, $result);
        $this->assertSame(15, $result[0]['id']);
        $this->assertSame('2026-05-01 00:00:00', $result[0]['lastmod']);
        $this->assertSame(12, $result[1]['id']);
        $this->assertSame('2026-02-01 00:00:00', $result[1]['lastmod']);
    }

    #[Test]
    public function testGenerateSitemapXmlDoesNotDoubleEscapeUrls(): void
    {
        $stmtMock1 = $this->createStub(PDOStatement::class);
        $stmtMock1->method('fetchAll')->willReturn([]);

        $stmtMock2 = $this->createStub(PDOStatement::class);
        $stmtMock2->method('fetchAll')->willReturn([]);

        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($stmtMock1, $stmtMock2);

        $customSitemapService = new SitemapService($this->pdoMock, "http://test.local?page=main&version=2");
        $xml = $customSitemapService->generateSitemapXml();

        // Valid XML encoding produces &amp; and must not produce &amp;amp;
        $this->assertStringContainsString('<loc>http://test.local?page=main&amp;version=2/</loc>', $xml);
        $this->assertStringNotContainsString('&amp;amp;', $xml);
    }
}
