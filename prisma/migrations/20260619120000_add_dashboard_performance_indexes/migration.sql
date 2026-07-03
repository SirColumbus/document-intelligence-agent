CREATE INDEX "Document_userId_status_createdAt_idx" ON "Document"("userId", "status", "createdAt");

CREATE INDEX "Document_userId_status_updatedAt_idx" ON "Document"("userId", "status", "updatedAt");

CREATE INDEX "AgentConversation_userId_updatedAt_idx" ON "AgentConversation"("userId", "updatedAt");

CREATE INDEX "AgentMessage_conversationId_role_idx" ON "AgentMessage"("conversationId", "role");

CREATE INDEX "AgentMessage_role_createdAt_idx" ON "AgentMessage"("role", "createdAt");
