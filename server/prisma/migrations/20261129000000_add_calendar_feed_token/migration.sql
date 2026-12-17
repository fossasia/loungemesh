ALTER TABLE "User" ADD COLUMN "calendarFeedToken" TEXT;

UPDATE "User" SET "calendarFeedToken" = gen_random_uuid()::text WHERE "calendarFeedToken" IS NULL;

ALTER TABLE "User" ALTER COLUMN "calendarFeedToken" SET DEFAULT gen_random_uuid()::text;
ALTER TABLE "User" ALTER COLUMN "calendarFeedToken" SET NOT NULL;
CREATE UNIQUE INDEX "User_calendarFeedToken_key" ON "User"("calendarFeedToken");