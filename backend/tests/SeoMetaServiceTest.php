<?php

declare(strict_types=1);

namespace App\Tests;

use App\Services\SeoMetaService;
use PDO;
use PDOStatement;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;
use RuntimeException;

/**
 * SeoMetaServiceTest
 *
 * Verifies query-parameter metadata resolution, canonical URL generation,
 * truncation/entity parity, and graceful DB failure fallbacks.
 */
#[CoversClass(SeoMetaService::class)]
class SeoMetaServiceTest extends TestCase
{
    /**
     * @var PDO&MockObject
     */
    private PDO $pdoMock;

    /**
     * Sets up test fixtures.
     */
    #[\Override]
    protected function setUp(): void
    {
        $this->pdoMock = $this->createMock(PDO::class);
    }

    #[Test]
    public function testRequiresDatabaseDetectsDbBackedParameters(): void
    {
        $this->assertFalse(SeoMetaService::requiresDatabase([]));
        $this->assertFalse(SeoMetaService::requiresDatabase(['page' => 'about']));
        $this->assertFalse(SeoMetaService::requiresDatabase(['dashpoint' => '   ']));
        $this->assertFalse(SeoMetaService::requiresDatabase(['dashpoint' => ['invalid']]));
        $this->assertFalse(SeoMetaService::requiresDatabase(['summary' => '0']));
        $this->assertFalse(SeoMetaService::requiresDatabase(['summary' => '-4']));
        $this->assertFalse(SeoMetaService::requiresDatabase(['summary' => 'abc']));
        $this->assertFalse(SeoMetaService::requiresDatabase(['game' => '0']));
        $this->assertFalse(SeoMetaService::requiresDatabase(['profile' => '']));

        $this->assertTrue(SeoMetaService::requiresDatabase(['dashpoint' => 'GD001-AAAA']));
        $this->assertTrue(SeoMetaService::requiresDatabase(['summary' => '7']));
        $this->assertTrue(SeoMetaService::requiresDatabase(['game' => '3']));
        $this->assertTrue(SeoMetaService::requiresDatabase(['profile' => 'TestUser']));
    }

    #[Test]
    public function testResolveDefaultAndStaticPagesWithoutDatabase(): void
    {
        $service = new SeoMetaService(null, 'https://www.geodashing.org/');

        $home = $service->resolve([]);
        $this->assertSame('Geodashing V2 | The Global GPS Challenge', $home['title']);
        $this->assertSame(
            'A fun location-based scavenger hunt using randomized global dashpoints to explore the world.',
            $home['description']
        );
        $this->assertSame('https://www.geodashing.org/', $home['canonical']);

        $about = $service->resolve(['page' => 'about']);
        $this->assertSame('About Geodashing V2 | The Global GPS Challenge', $about['title']);
        $this->assertSame('https://www.geodashing.org/?page=about', $about['canonical']);

        $howTo = $service->resolve(['page' => 'how-to']);
        $this->assertSame('How to Play | Geodashing V2', $howTo['title']);
        $this->assertSame('https://www.geodashing.org/?page=how-to', $howTo['canonical']);

        $contact = $service->resolve(['page' => 'contact']);
        $this->assertSame('Contact | Geodashing V2', $contact['title']);
        $this->assertSame('https://www.geodashing.org/?page=contact', $contact['canonical']);

        $unknownPage = $service->resolve(['page' => 'nonexistent']);
        $this->assertSame($home, $unknownPage);
    }

    #[Test]
    public function testResolveDashpointWithVisitAndMultibyteNoteTruncation(): void
    {
        $longNote = str_repeat('é', 120);
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())
            ->method('execute')
            ->with(['id' => 'gd000-aaaa'])
            ->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetch')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                'id' => 'GD000-AAAA',
                'lat' => 51.5074,
                'lon' => -0.1278,
                'visit_count' => 1,
                'first_note' => "  {$longNote}\n\tmore  ",
            ]);

        $this->pdoMock->expects($this->once())
            ->method('prepare')
            ->with($this->callback(static function (string $sql): bool {
                return str_contains($sql, 'ST_Latitude(d.location)')
                    && str_contains($sql, 'ST_Longitude(d.location)')
                    && !str_contains($sql, 'ST_X(')
                    && !str_contains($sql, 'ST_Y(');
            }))
            ->willReturn($stmtMock);

        $service = new SeoMetaService($this->pdoMock);
        $meta = $service->resolve(['dashpoint' => ' gd000-aaaa ']);

        $this->assertSame('GD000-AAAA Dashpoint (1 Visit) | Geodashing V2', $meta['title']);
        $this->assertStringStartsWith(
            'Dashpoint GD000-AAAA at 51.50740, -0.12780 (1 visit). ' . str_repeat('é', 97) . '...',
            $meta['description']
        );
        $this->assertLessThanOrEqual(160, mb_strlen($meta['description'], 'UTF-8'));
        $this->assertSame('https://www.geodashing.org/?dashpoint=GD000-AAAA', $meta['canonical']);
    }

    #[Test]
    public function testResolveDashpointWithZeroVisitsAndFallback(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetch')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                'id' => 'GD001-ZERO',
                'lat' => 40.7128,
                'lon' => -74.006,
                'visit_count' => 0,
                'first_note' => null,
            ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($stmtMock);

        $service = new SeoMetaService($this->pdoMock);
        $meta = $service->resolve(['dashpoint' => 'GD001-ZERO']);

        $this->assertSame('GD001-ZERO Dashpoint (0 Visits) | Geodashing V2', $meta['title']);
        $this->assertSame(
            'Dashpoint GD001-ZERO at 40.71280, -74.00600 (0 visits).',
            $meta['description']
        );

        $noDbService = new SeoMetaService(null);
        $fallback = $noDbService->resolve(['dashpoint' => 'GD002-ACFZ']);
        $this->assertSame('GD002-ACFZ Dashpoint | Geodashing V2', $fallback['title']);
        $this->assertSame(
            'View coordinates, history, and player visit logs for Geodashing dashpoint GD002-ACFZ.',
            $fallback['description']
        );
        $this->assertSame('https://www.geodashing.org/?dashpoint=GD002-ACFZ', $fallback['canonical']);
    }

    #[Test]
    public function testResolveSummaryDecodesEntitiesAndTruncatesUtf8(): void
    {
        $summaryBody = '<p>Tom &amp; Jerry&rsquo;s&nbsp;&nbsp;adventure: ' . str_repeat('x', 170) . '</p>';
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())
            ->method('execute')
            ->with(['id' => 7])
            ->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetch')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                'id' => 7,
                'title' => 'Recalculations',
                'start_time' => '2026-10-01 00:00:00',
                'summary' => $summaryBody,
            ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($stmtMock);

        $service = new SeoMetaService($this->pdoMock);
        $meta = $service->resolve(['summary' => '7']);

        $this->assertSame('Oct 2026 Game 7 Summary | Geodashing V2', $meta['title']);
        $this->assertStringStartsWith("Tom & Jerry’s adventure: ", $meta['description']);
        $this->assertStringEndsWith('...', $meta['description']);
        $this->assertSame(155, mb_strlen($meta['description'], 'UTF-8'));
        $this->assertSame('https://www.geodashing.org/?summary=7', $meta['canonical']);
    }

    #[Test]
    public function testResolveSummaryHandlesNullSummaryAndInvalidId(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())->method('execute')->with(['id' => 2])->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetch')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                'id' => 2,
                'title' => 'Active Cycle',
                'start_time' => '2026-12-01 00:00:00',
                'summary' => null,
            ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($stmtMock);

        $service = new SeoMetaService($this->pdoMock);
        $nullSummary = $service->resolve(['summary' => '2']);
        $this->assertSame('Game 2 (Dec 2026) Leaderboard | Geodashing V2', $nullSummary['title']);
        $this->assertSame(
            'Player rankings and dashpoint scores for Geodashing Game 2: Active Cycle (Dec 2026).',
            $nullSummary['description']
        );
        $this->assertSame('https://www.geodashing.org/?summary=2', $nullSummary['canonical']);

        $invalid = $service->resolve(['summary' => '0']);
        $this->assertSame('Leaderboard | Geodashing V2', $invalid['title']);
        $this->assertSame('https://www.geodashing.org/', $invalid['canonical']);
    }

    #[Test]
    public function testResolveGameMetadata(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())->method('execute')->with(['id' => 4])->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetch')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                'id' => 4,
                'title' => 'Summer Dash',
                'start_time' => '2026-07-01 00:00:00',
            ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($stmtMock);

        $service = new SeoMetaService($this->pdoMock);
        $meta = $service->resolve(['game' => '4']);

        $this->assertSame('Game 4 (Jul 2026) Leaderboard | Geodashing V2', $meta['title']);
        $this->assertSame(
            'Player rankings and dashpoint scores for Geodashing Game 4: Summer Dash (Jul 2026).',
            $meta['description']
        );
        $this->assertSame('https://www.geodashing.org/?game=4', $meta['canonical']);

        $invalidGame = $service->resolve(['game' => 'not-a-number']);
        $this->assertSame('Leaderboard | Geodashing V2', $invalidGame['title']);
        $this->assertSame('https://www.geodashing.org/', $invalidGame['canonical']);
    }

    #[Test]
    public function testResolveProfileAggregatesVisitsAndHandlesExceptions(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())
            ->method('execute')
            ->with(['username' => 'testuser'])
            ->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetch')
            ->with(PDO::FETCH_ASSOC)
            ->willReturn([
                'username' => 'TestUser',
                'lifetime_score' => 12,
                'total_finds' => 4,
            ]);

        $this->pdoMock->expects($this->once())
            ->method('prepare')
            ->with($this->callback(static function (string $sql): bool {
                return str_contains($sql, 'COALESCE(SUM(v.score_awarded), 0)')
                    && str_contains($sql, 'LEFT JOIN visits v');
            }))
            ->willReturn($stmtMock);

        $service = new SeoMetaService($this->pdoMock);
        $meta = $service->resolve(['profile' => 'testuser']);

        $this->assertSame('TestUser — Player Profile | Geodashing V2', $meta['title']);
        $this->assertSame(
            'Geodashing profile for TestUser: 12 points across 4 logged dashpoints.',
            $meta['description']
        );
        $this->assertSame('https://www.geodashing.org/?profile=TestUser', $meta['canonical']);

        $brokenPdo = $this->createMock(PDO::class);
        $brokenPdo->method('prepare')->willThrowException(new RuntimeException('DB gone'));
        $fallbackService = new SeoMetaService($brokenPdo);
        $fallback = $fallbackService->resolve(['profile' => 'Alice User']);

        $this->assertSame('Alice User — Player Profile | Geodashing V2', $fallback['title']);
        $this->assertSame(
            'View Geodashing V2 player profile, lifetime score, and dashpoint visit logs for Alice User.',
            $fallback['description']
        );
        $this->assertSame('https://www.geodashing.org/?profile=Alice%20User', $fallback['canonical']);
    }
}
