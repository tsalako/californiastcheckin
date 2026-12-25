-- Only adds columns and tables. Safe to run again if it was already applied by hand.

-- AlterTable
ALTER TABLE "Raffle" ADD COLUMN IF NOT EXISTS "printsAssignedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "RaffleWinner" ADD COLUMN IF NOT EXISTS "photoId" TEXT,
ADD COLUMN IF NOT EXISTS "picksSubmittedAt" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "printDeclined" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE IF NOT EXISTS "RafflePhoto" (
    "id" TEXT NOT NULL,
    "raffleId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isLarge" BOOLEAN NOT NULL DEFAULT false,
    "fullClearedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RafflePhoto_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "RafflePick" (
    "id" TEXT NOT NULL,
    "winnerId" TEXT NOT NULL,
    "photoId" TEXT NOT NULL,
    "rank" INTEGER NOT NULL,

    CONSTRAINT "RafflePick_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RafflePhoto_raffleId_idx" ON "RafflePhoto"("raffleId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "RafflePick_photoId_idx" ON "RafflePick"("photoId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RafflePick_winnerId_rank_key" ON "RafflePick"("winnerId", "rank");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RafflePick_winnerId_photoId_key" ON "RafflePick"("winnerId", "photoId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "RaffleWinner_photoId_key" ON "RaffleWinner"("photoId");

-- AddForeignKey
ALTER TABLE "RaffleWinner" DROP CONSTRAINT IF EXISTS "RaffleWinner_photoId_fkey";
ALTER TABLE "RaffleWinner" ADD CONSTRAINT "RaffleWinner_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "RafflePhoto"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RafflePhoto" DROP CONSTRAINT IF EXISTS "RafflePhoto_raffleId_fkey";
ALTER TABLE "RafflePhoto" ADD CONSTRAINT "RafflePhoto_raffleId_fkey" FOREIGN KEY ("raffleId") REFERENCES "Raffle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RafflePick" DROP CONSTRAINT IF EXISTS "RafflePick_winnerId_fkey";
ALTER TABLE "RafflePick" ADD CONSTRAINT "RafflePick_winnerId_fkey" FOREIGN KEY ("winnerId") REFERENCES "RaffleWinner"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RafflePick" DROP CONSTRAINT IF EXISTS "RafflePick_photoId_fkey";
ALTER TABLE "RafflePick" ADD CONSTRAINT "RafflePick_photoId_fkey" FOREIGN KEY ("photoId") REFERENCES "RafflePhoto"("id") ON DELETE CASCADE ON UPDATE CASCADE;
