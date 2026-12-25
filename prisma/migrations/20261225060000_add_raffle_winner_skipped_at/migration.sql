-- Safe to run if the column was already added by hand.
-- AlterTable
ALTER TABLE "RaffleWinner" ADD COLUMN IF NOT EXISTS "skippedAt" TIMESTAMP(3);
