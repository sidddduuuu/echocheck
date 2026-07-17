import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { relations } from "drizzle-orm";

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  status: text("status").notNull().default("live"),
  createdAt: integer("created_at").notNull(),
});

export const memoryItems = sqliteTable("memory_items", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  source: text("source").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  meta: text("meta"),
  createdAt: integer("created_at").notNull(),
});

export const transcripts = sqliteTable("transcripts", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  speaker: text("speaker").notNull(),
  text: text("text").notNull(),
  isFinal: integer("is_final").notNull().default(1),
  createdAt: integer("created_at").notNull(),
});

export const interventions = sqliteTable("interventions", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull(),
  transcriptId: text("transcript_id"),
  conflicts: text("conflicts").notNull(),
  proposedAction: text("proposed_action").notNull(),
  speechText: text("speech_text").notNull(),
  status: text("status").notNull().default("pending"),
  createdAt: integer("created_at").notNull(),
});

export const actionLog = sqliteTable("action_log", {
  id: text("id").primaryKey(),
  interventionId: text("intervention_id").notNull(),
  kind: text("kind").notNull(),
  status: text("status").notNull().default("pending"),
  detail: text("detail"),
  externalId: text("external_id"),
  createdAt: integer("created_at").notNull(),
});

export const sessionsRelations = relations(sessions, ({ many }) => ({
  memoryItems: many(memoryItems),
  transcripts: many(transcripts),
  interventions: many(interventions),
}));

export const memoryItemsRelations = relations(memoryItems, ({ one }) => ({
  session: one(sessions, { fields: [memoryItems.sessionId], references: [sessions.id] }),
}));

export const transcriptsRelations = relations(transcripts, ({ one }) => ({
  session: one(sessions, { fields: [transcripts.sessionId], references: [sessions.id] }),
}));

export const interventionsRelations = relations(interventions, ({ one, many }) => ({
  session: one(sessions, { fields: [interventions.sessionId], references: [sessions.id] }),
  actions: many(actionLog),
}));

export const actionLogRelations = relations(actionLog, ({ one }) => ({
  intervention: one(interventions, { fields: [actionLog.interventionId], references: [interventions.id] }),
}));
