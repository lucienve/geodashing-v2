<?php

declare(strict_types=1);

namespace App\Tests;

use App\Services\DashpointService;
use App\Services\ReactionService;
use PDO;
use PDOStatement;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

/**
 * DashpointServiceTest
 *
 * Verifies DashpointService retrieval and visit ledger hydration.
 */
#[CoversClass(DashpointService::class)]
class DashpointServiceTest extends TestCase
{
    /**
     * @var PDO&MockObject
     */
    private PDO $pdoMock;

    /**
     * @var DashpointService
     */
    private DashpointService $dashpointService;

    /**
     * @var ReactionService&MockObject
     */
    private ReactionService $reactionServiceMock;

    /**
     * Sets up the test fixtures.
     */
    #[\Override]
    protected function setUp(): void
    {
        // Synthesize the PDO connection so we don't accidentally touch the actual active Geodashing database
        $this->pdoMock = $this->createMock(PDO::class);
        $this->reactionServiceMock = $this->createMock(ReactionService::class);
        $this->dashpointService = new DashpointService($this->pdoMock, $this->reactionServiceMock);
    }

    /**
     * Verifies getDashpointDetails returns dashpoint metadata and decoded visit photos.
     */
    #[Test]
    public function testGetDashpointDetailsSuccess(): void
    {
        $dashpointId = 'GD001-AAAA';

        // 1. Mock the first query pulling target metadata (Location)
        $stmtMock1 = $this->createMock(PDOStatement::class);
        $stmtMock1->expects($this->once())
            ->method('execute')
            ->with(['id' => $dashpointId])
            ->willReturn(true);
        $stmtMock1->expects($this->once())
            ->method('fetch')
            ->willReturn([
                'id' => $dashpointId,
                'lat' => 39.8283,
                'lon' => -98.5795,
                'game_id' => 1
            ]);

        // 2. Mock the second query pulling the Historical Ledgers (Visits JOIN Users)
        $stmtMock2 = $this->createMock(PDOStatement::class);
        $stmtMock2->expects($this->once())
            ->method('execute')
            ->with(['id' => $dashpointId])
            ->willReturn(true);
        $stmtMock2->expects($this->once())
            ->method('fetchAll')
            ->willReturn([
                [
                    'visit_id' => 50,
                    'username' => 'LucienDashes',
                    'allow_reactions' => 1,
                    'reported_time' => '2026-03-28 12:00:00',
                    'score_awarded' => 3,
                    'notes' => 'Tough hike.',
                    'photos' => '["/uploads/pic1.jpg"]' // Representing MySQL JSON structures
                ]
            ]);

        // Sequence the PDO prepare statements securely matching the Service logic exactly
        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($stmtMock1, $stmtMock2);

        $this->reactionServiceMock->expects($this->once())
            ->method('getReactionsForVisits')
            ->with([50])
            ->willReturn([
                50 => [
                    ['type' => 'trek', 'count' => 1, 'users' => ['Scout']],
                ],
            ]);

        $result = $this->dashpointService->getDashpointDetails($dashpointId);

        // Core assertions confirming the Payload array builds correctly
        $this->assertNotNull($result);
        $this->assertEquals($dashpointId, $result['id']);
        $this->assertEquals(39.8283, $result['lat']);
        $this->assertCount(1, $result['visits']);
        $this->assertEquals('LucienDashes', $result['visits'][0]['username']);
        $this->assertTrue($result['visits'][0]['allow_reactions']);
        $this->assertSame([
            ['type' => 'trek', 'count' => 1, 'users' => ['Scout']],
        ], $result['visits'][0]['reactions']);

        // Ensure the JSON parser successfully mapped the raw string back into a PHP Array
        $this->assertIsArray($result['visits'][0]['photos']);
        $this->assertEquals('/uploads/pic1.jpg', $result['visits'][0]['photos'][0]);
    }

    /**
     * Verifies opted-out authors have allow_reactions=false and empty reactions without querying reactions.
     */
    #[Test]
    public function testGetDashpointDetailsHidesReactionsWhenOptedOut(): void
    {
        $dashpointId = 'GD001-OPTO';

        $stmtMock1 = $this->createMock(PDOStatement::class);
        $stmtMock1->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock1->expects($this->once())->method('fetch')->willReturn([
            'id' => $dashpointId,
            'lat' => 40.0,
            'lon' => -74.0,
            'game_id' => 2,
        ]);

        $stmtMock2 = $this->createMock(PDOStatement::class);
        $stmtMock2->expects($this->once())->method('execute')->willReturn(true);
        $stmtMock2->expects($this->once())->method('fetchAll')->willReturn([
            [
                'visit_id' => 99,
                'username' => 'QuietDasher',
                'allow_reactions' => 0,
                'reported_time' => '2026-04-01 10:00:00',
                'score_awarded' => 3,
                'notes' => 'Quiet log.',
                'photos' => '[]',
            ],
        ]);

        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($stmtMock1, $stmtMock2);

        $this->reactionServiceMock->expects($this->never())->method('getReactionsForVisits');

        $result = $this->dashpointService->getDashpointDetails($dashpointId);

        $this->assertNotNull($result);
        $this->assertFalse($result['visits'][0]['allow_reactions']);
        $this->assertSame([], $result['visits'][0]['reactions']);
    }

    /**
     * Verifies getDashpointDetails returns null when a dashpoint is not found.
     */
    #[Test]
    public function testGetDashpointDetailsNotFound(): void
    {
        $dashpointId = 'GD001-GHOS';

        $stmtMock1 = $this->createMock(PDOStatement::class);
        $stmtMock1->expects($this->once())
            ->method('execute')
            ->willReturn(true);

        // Simulating the PDO engine returning `false` when a Dashpoint lacks mapping
        $stmtMock1->expects($this->once())
            ->method('fetch')
            ->willReturn(false);

        $this->pdoMock->expects($this->once())
            ->method('prepare')
            ->willReturn($stmtMock1);

        $this->reactionServiceMock->expects($this->never())->method('getReactionsForVisits');

        $result = $this->dashpointService->getDashpointDetails($dashpointId);

        $this->assertNull($result);
    }
}
