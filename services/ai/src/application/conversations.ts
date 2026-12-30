import type { Postgres } from '../adapters/postgres';
import type { ChatOwner } from './owner';

export type ConversationRow = {
  id: string;
  user_id: string | null;
  session_id: string | null;
  title: string;
  status: 'ACTIVE' | 'ARCHIVED';
  created_at: Date | string;
  updated_at: Date | string;
};

function time(value: Date | string | undefined): number {
  if (!value) return 0;
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

export async function listActiveConversations(db: Postgres, owner: ChatOwner): Promise<ConversationRow[]> {
  const rows = owner.userId
    ? (await db.query<ConversationRow>(
      `SELECT id, user_id, session_id, title, status, created_at, updated_at
       FROM ai_conversations
       WHERE user_id=$1 AND status='ACTIVE'
       ORDER BY updated_at DESC`,
      [owner.userId],
    )).rows
    : (await db.query<ConversationRow>(
      `SELECT id, user_id, session_id, title, status, created_at, updated_at
       FROM ai_conversations
       WHERE session_id=$1 AND user_id IS NULL AND status='ACTIVE'
       ORDER BY updated_at DESC`,
      [owner.sessionId],
    )).rows;
  return rows;
}

export async function consolidateActiveConversations(db: Postgres, owner: ChatOwner): Promise<ConversationRow | null> {
  const active = await listActiveConversations(db, owner);
  if (active.length <= 1) return active[0] ?? null;

  const lastMessageAt = new Map<string, number>();
  for (const conversation of active) {
    const stamps = (await db.query<{ created_at: Date | string }>(
      `SELECT created_at FROM ai_messages WHERE conversation_id=$1 ORDER BY created_at ASC`,
      [conversation.id],
    )).rows;
    const last = stamps.at(-1)?.created_at;
    if (last) lastMessageAt.set(conversation.id, time(last));
  }

  const ranked = [...active].sort((left, right) => {
    const leftMessages = lastMessageAt.get(left.id) ?? 0;
    const rightMessages = lastMessageAt.get(right.id) ?? 0;
    if (leftMessages !== rightMessages) return rightMessages - leftMessages;
    return time(right.updated_at) - time(left.updated_at);
  });
  const keeper = ranked[0]!;
  const extras = ranked.slice(1);

  for (const extra of extras) {
    await db.query(
      'UPDATE ai_messages SET conversation_id=$1 WHERE conversation_id=$2',
      [keeper.id, extra.id],
    );
    await db.query(
      `UPDATE ai_conversations SET status='ARCHIVED', updated_at=now() WHERE id=$1`,
      [extra.id],
    );
  }

  const latest = Math.max(time(keeper.updated_at), ...extras.map((row) => lastMessageAt.get(row.id) ?? time(row.updated_at)));
  if (latest > time(keeper.updated_at)) {
    await db.query('UPDATE ai_conversations SET updated_at=$2 WHERE id=$1', [keeper.id, new Date(latest).toISOString()]);
  }

  return (await db.query<ConversationRow>(
    `SELECT id, user_id, session_id, title, status, created_at, updated_at
     FROM ai_conversations WHERE id=$1`,
    [keeper.id],
  )).rows[0] ?? keeper;
}

export async function archiveActiveConversations(db: Postgres, owner: ChatOwner): Promise<void> {
  const active = await listActiveConversations(db, owner);
  for (const conversation of active) {
    await db.query(
      `UPDATE ai_conversations SET status='ARCHIVED', updated_at=now() WHERE id=$1`,
      [conversation.id],
    );
  }
}
