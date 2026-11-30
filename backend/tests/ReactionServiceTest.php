<?php

declare(strict_types=1);

namespace App\Tests;

use App\Services\ReactionService;
use PDO;
use PDOStatement;
use PHPUnit\Framework\Attributes\CoversClass;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\MockObject\MockObject;
use PHPUnit\Framework\TestCase;

/**
 * ReactionServiceTest
 *
 * Verifies positive visit reaction persistence, validation rules, batch
 * hydration, and account-wide reaction opt-out preferences.
 */
#[CoversClass(ReactionService::class)]
class ReactionServiceTest extends TestCase
{
    /**
     * @var PDO&MockObject
     */
    private PDO $pdoMock;

    /**
     * @var ReactionService
     */
    private ReactionService $reactionService;

    /**
     * Sets up the test fixtures.
     */
    #[\Override]
    protected function setUp(): void
    {
        $this->pdoMock = $this->createMock(PDO::class);
        $this->reactionService = new ReactionService($this->pdoMock);
    }

    /**
     * Verifies empty visit ID lists return immediately without querying the database.
     */
    #[Test]
    public function getReactionsForVisitsReturnsEmptyForEmptyInput(): void
    {
        $this->pdoMock->expects($this->never())->method('prepare');

        $result = $this->reactionService->getReactionsForVisits([]);
        $this->assertSame([], $result);
    }

    /**
     * Verifies batch reaction loading deduplicates IDs, groups by visit, and orders by ALLOWED_TYPES.
     */
    #[Test]
    public function getReactionsForVisitsGroupsAndOrdersCorrectly(): void
    {
        $stmtMock = $this->createMock(PDOStatement::class);
        $stmtMock->expects($this->once())
            ->method('execute')
            ->with([10, 11])
            ->willReturn(true);
        $stmtMock->expects($this->once())
            ->method('fetchAll')
            ->willReturn([
                ['visit_id' => 10, 'reaction_type' => 'trek', 'username' => 'Alice'],
                ['visit_id' => 10, 'reaction_type' => 'like', 'username' => 'Bob'],
                ['visit_id' => 10, 'reaction_type' => 'trek', 'username' => 'Charlie'],
                ['visit_id' => 11, 'reaction_type' => 'funny', 'username' => 'Dana'],
            ]);

        $this->pdoMock->expects($this->once())
            ->method('prepare')
            ->willReturn($stmtMock);

        $result = $this->reactionService->getReactionsForVisits([10, '10', 11, 0, -5]);

        $this->assertSame([
            10 => [
                ['type' => 'like', 'count' => 1, 'users' => ['Bob']],
                ['type' => 'trek', 'count' => 2, 'users' => ['Alice', 'Charlie']],
            ],
            11 => [
                ['type' => 'funny', 'count' => 1, 'users' => ['Dana']],
            ],
        ], $result);
    }

    /**
     * Verifies addReaction inserts a valid peer reaction and returns updated reactions.
     */
    #[Test]
    public function addReactionSucceedsForValidPeer(): void
    {
        $visitStmt = $this->createMock(PDOStatement::class);
        $visitStmt->expects($this->once())
            ->method('execute')
            ->with([':visit_id' => 42])
            ->willReturn(true);
        $visitStmt->expects($this->once())
            ->method('fetch')
            ->willReturn([
                'id' => 42,
                'user_id' => 1,
                'status' => 'approved',
                'allow_reactions' => 1,
            ]);

        $insertStmt = $this->createMock(PDOStatement::class);
        $insertStmt->expects($this->once())
            ->method('execute')
            ->with([
                ':visit_id' => 42,
                ':user_id' => 2,
                ':type' => 'photo',
            ])
            ->willReturn(true);

        $batchStmt = $this->createMock(PDOStatement::class);
        $batchStmt->expects($this->once())
            ->method('execute')
            ->with([42])
            ->willReturn(true);
        $batchStmt->expects($this->once())
            ->method('fetchAll')
            ->willReturn([
                ['visit_id' => 42, 'reaction_type' => 'photo', 'username' => 'NewUser'],
            ]);

        $this->pdoMock->expects($this->exactly(3))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($visitStmt, $insertStmt, $batchStmt);

        $result = $this->reactionService->addReaction(2, 42, 'photo');

        $this->assertSame('success', $result['status']);
        $this->assertSame(42, $result['visit_id']);
        $this->assertSame([
            ['type' => 'photo', 'count' => 1, 'users' => ['NewUser']],
        ], $result['reactions']);
    }

    /**
     * Verifies addReaction rejects unknown reaction types with 400.
     */
    #[Test]
    public function addReactionRejectsInvalidType(): void
    {
        $this->pdoMock->expects($this->never())->method('prepare');

        $result = $this->reactionService->addReaction(2, 42, 'angry');

        $this->assertSame('error', $result['status']);
        $this->assertSame(400, $result['code']);
    }

    /**
     * Verifies addReaction rejects missing or unapproved visits with 404.
     */
    #[Test]
    public function addReactionRejectsMissingOrUnapprovedVisit(): void
    {
        $visitStmt = $this->createMock(PDOStatement::class);
        $visitStmt->expects($this->once())->method('execute')->willReturn(true);
        $visitStmt->expects($this->once())->method('fetch')->willReturn([
            'id' => 42,
            'user_id' => 1,
            'status' => 'pending',
            'allow_reactions' => 1,
        ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($visitStmt);

        $result = $this->reactionService->addReaction(2, 42, 'like');

        $this->assertSame('error', $result['status']);
        $this->assertSame(404, $result['code']);
    }

    /**
     * Verifies addReaction rejects self-reactions with 403.
     */
    #[Test]
    public function addReactionRejectsSelfReaction(): void
    {
        $visitStmt = $this->createMock(PDOStatement::class);
        $visitStmt->expects($this->once())->method('execute')->willReturn(true);
        $visitStmt->expects($this->once())->method('fetch')->willReturn([
            'id' => 42,
            'user_id' => 2,
            'status' => 'approved',
            'allow_reactions' => 1,
        ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($visitStmt);

        $result = $this->reactionService->addReaction(2, 42, 'like');

        $this->assertSame('error', $result['status']);
        $this->assertSame(403, $result['code']);
    }

    /**
     * Verifies addReaction rejects reactions when the log author opted out.
     */
    #[Test]
    public function addReactionRejectsOptedOutAuthor(): void
    {
        $visitStmt = $this->createMock(PDOStatement::class);
        $visitStmt->expects($this->once())->method('execute')->willReturn(true);
        $visitStmt->expects($this->once())->method('fetch')->willReturn([
            'id' => 42,
            'user_id' => 1,
            'status' => 'approved',
            'allow_reactions' => 0,
        ]);

        $this->pdoMock->expects($this->once())->method('prepare')->willReturn($visitStmt);

        $result = $this->reactionService->addReaction(2, 42, 'like');

        $this->assertSame('error', $result['status']);
        $this->assertSame(403, $result['code']);
    }

    /**
     * Verifies removeReaction deletes the reaction and returns empty array if author opted out.
     */
    #[Test]
    public function removeReactionSucceedsAndHidesIfAuthorOptedOut(): void
    {
        $visitStmt = $this->createMock(PDOStatement::class);
        $visitStmt->expects($this->once())->method('execute')->willReturn(true);
        $visitStmt->expects($this->once())->method('fetch')->willReturn([
            'id' => 42,
            'user_id' => 1,
            'status' => 'approved',
            'allow_reactions' => 0,
        ]);

        $deleteStmt = $this->createMock(PDOStatement::class);
        $deleteStmt->expects($this->once())
            ->method('execute')
            ->with([
                ':visit_id' => 42,
                ':user_id' => 2,
                ':type' => 'trek',
            ])
            ->willReturn(true);

        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($visitStmt, $deleteStmt);

        $result = $this->reactionService->removeReaction(2, 42, 'trek');

        $this->assertSame('success', $result['status']);
        $this->assertSame(42, $result['visit_id']);
        $this->assertSame([], $result['reactions']);
    }

    /**
     * Verifies removeReaction returns remaining reactions when author allows reactions.
     */
    #[Test]
    public function removeReactionReturnsUpdatedReactionsWhenAllowed(): void
    {
        $visitStmt = $this->createMock(PDOStatement::class);
        $visitStmt->expects($this->once())->method('execute')->willReturn(true);
        $visitStmt->expects($this->once())->method('fetch')->willReturn([
            'id' => 42,
            'user_id' => 1,
            'status' => 'approved',
            'allow_reactions' => 1,
        ]);

        $deleteStmt = $this->createMock(PDOStatement::class);
        $deleteStmt->expects($this->once())->method('execute')->willReturn(true);

        $batchStmt = $this->createMock(PDOStatement::class);
        $batchStmt->expects($this->once())->method('execute')->with([42])->willReturn(true);
        $batchStmt->expects($this->once())->method('fetchAll')->willReturn([
            ['visit_id' => 42, 'reaction_type' => 'story', 'username' => 'OtherUser'],
        ]);

        $this->pdoMock->expects($this->exactly(3))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($visitStmt, $deleteStmt, $batchStmt);

        $result = $this->reactionService->removeReaction(2, 42, 'like');

        $this->assertSame('success', $result['status']);
        $this->assertSame([
            ['type' => 'story', 'count' => 1, 'users' => ['OtherUser']],
        ], $result['reactions']);
    }

    /**
     * Verifies removeReaction rejects invalid types and missing visits.
     */
    #[Test]
    public function removeReactionRejectsInvalidTypeAndMissingVisit(): void
    {
        $this->pdoMock->expects($this->once())->method('prepare')->willReturnCallback(function (): PDOStatement {
            $stmt = $this->createStub(PDOStatement::class);
            $stmt->method('fetch')->willReturn(false);
            return $stmt;
        });

        $invalid = $this->reactionService->removeReaction(2, 42, 'bad');
        $this->assertSame(400, $invalid['code']);

        $missing = $this->reactionService->removeReaction(2, 42, 'like');
        $this->assertSame(404, $missing['code']);
    }

    /**
     * Verifies setReactionPreference updates allow_reactions cleanly even when idempotent.
     */
    #[Test]
    public function setReactionPreferenceUpdatesFlag(): void
    {
        $stmtDisable = $this->createMock(PDOStatement::class);
        $stmtDisable->expects($this->once())
            ->method('execute')
            ->with([':allow' => 0, ':id' => 7])
            ->willReturn(true);
        $stmtDisable->method('rowCount')->willReturn(0);

        $stmtEnable = $this->createMock(PDOStatement::class);
        $stmtEnable->expects($this->once())
            ->method('execute')
            ->with([':allow' => 1, ':id' => 7])
            ->willReturn(true);

        $this->pdoMock->expects($this->exactly(2))
            ->method('prepare')
            ->willReturnOnConsecutiveCalls($stmtDisable, $stmtEnable);

        $offRes = $this->reactionService->setReactionPreference(7, false);
        $this->assertSame('success', $offRes['status']);
        $this->assertFalse($offRes['allow_reactions']);

        $onRes = $this->reactionService->setReactionPreference(7, true);
        $this->assertSame('success', $onRes['status']);
        $this->assertTrue($onRes['allow_reactions']);
    }
}
