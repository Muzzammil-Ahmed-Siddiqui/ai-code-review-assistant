-- Add durable queue metadata to ReviewJob.
ALTER TABLE "ReviewJob"
  ADD COLUMN "payload" JSONB,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "maxAttempts" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "runAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN "lockedAt" TIMESTAMP(3),
  ADD COLUMN "lockedBy" TEXT;

-- Worker lookup and SaaS usage-limit indexes.
CREATE INDEX "ReviewJob_status_runAfter_idx" ON "ReviewJob"("status", "runAfter");
CREATE INDEX "ReviewJob_installationId_createdAt_idx" ON "ReviewJob"("installationId", "createdAt");
CREATE INDEX "ReviewJob_repositoryName_createdAt_idx" ON "ReviewJob"("repositoryName", "createdAt");
