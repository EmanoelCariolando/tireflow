CREATE TABLE "pending_reminder_deliveries" (
    "groupId" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "assignedUserId" TEXT NOT NULL,
    PRIMARY KEY ("groupId", "eventKey", "assignedUserId")
);
