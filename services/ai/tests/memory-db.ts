import { randomUUID } from 'node:crypto';
import type { Postgres } from '../src/adapters/postgres';

type Session = { id: string; token_hash: string };
type Conversation = {
  id: string;
  user_id: string | null;
  session_id: string | null;
  title: string;
  status: 'ACTIVE' | 'ARCHIVED';
  booking_draft: Record<string, unknown>;
  created_at: Date;
  updated_at: Date;
};
type Message = {
  id: string;
  conversation_id: string;
  role: 'USER' | 'ASSISTANT';
  message: string;
  created_at: Date;
};

export function createMemoryDb() {
  const sessions: Session[] = [];
  const conversations: Conversation[] = [];
  const messages: Message[] = [];
  const usage: unknown[] = [];
  const feedback: unknown[] = [];

  const query = async (sql: string, values: readonly unknown[] = []) => {
    const text = sql.replace(/\s+/g, ' ').trim();

    if (text.startsWith('INSERT INTO ai_guest_sessions')) {
      const row = { id: randomUUID(), token_hash: String(values[0]) };
      sessions.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (text.includes('FROM ai_guest_sessions WHERE token_hash')) {
      const row = sessions.find((item) => item.token_hash === values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (text.startsWith('UPDATE ai_guest_sessions SET last_seen_at')) {
      return { rows: [], rowCount: 1 };
    }
    if (text.includes('UPDATE ai_conversations SET user_id')) {
      for (const conversation of conversations) {
        if (conversation.session_id === values[1] && conversation.user_id == null) {
          conversation.user_id = String(values[0]);
        }
      }
      return { rows: [], rowCount: 1 };
    }
    if (text.startsWith('INSERT INTO ai_conversations')) {
      const now = new Date();
      const row: Conversation = {
        id: randomUUID(),
        user_id: (values[0] as string | null) ?? null,
        session_id: (values[1] as string | null) ?? null,
        title: String(values[2]),
        status: 'ACTIVE',
        booking_draft: {},
        created_at: now,
        updated_at: now,
      };
      conversations.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (text.includes('FROM ai_conversations WHERE id=')) {
      const row = conversations.find((item) => item.id === values[0]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (text.includes('FROM ai_conversations') && text.includes('user_id=$1')) {
      const rows = conversations
        .filter((item) => item.user_id === values[0] && item.status === 'ACTIVE')
        .sort((left, right) => right.updated_at.getTime() - left.updated_at.getTime());
      return { rows, rowCount: rows.length };
    }
    if (text.includes('FROM ai_conversations') && text.includes('session_id=$1')) {
      const rows = conversations
        .filter((item) => item.session_id === values[0] && item.user_id == null && item.status === 'ACTIVE')
        .sort((left, right) => right.updated_at.getTime() - left.updated_at.getTime());
      return { rows, rowCount: rows.length };
    }
    if (text.startsWith('UPDATE ai_conversations SET updated_at=$2 WHERE id=$1')) {
      const row = conversations.find((item) => item.id === values[0]);
      if (row) row.updated_at = new Date(String(values[1]));
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (text.includes("SET status='ARCHIVED'")) {
      const row = conversations.find((item) => item.id === values[0]);
      if (row) row.status = 'ARCHIVED';
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (text.includes('SET title=')) {
      const row = conversations.find((item) => item.id === values[0]);
      if (row) row.title = String(values[1]);
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (text.includes('SET booking_draft=')) {
      const row = conversations.find((item) => item.id === values[0]);
      if (row) {
        row.booking_draft = typeof values[1] === 'string' ? JSON.parse(String(values[1])) as Record<string, unknown> : (values[1] as Record<string, unknown>) ?? {};
        row.updated_at = new Date();
      }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (text.includes('SET updated_at=now() WHERE id=')) {
      const row = conversations.find((item) => item.id === values[0]);
      if (row) row.updated_at = new Date();
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (text.startsWith('INSERT INTO ai_messages')) {
      const row: Message = {
        id: randomUUID(),
        conversation_id: String(values[0]),
        role: text.includes("'USER'") ? 'USER' : 'ASSISTANT',
        message: String(values[1]),
        created_at: new Date(),
      };
      messages.push(row);
      return { rows: [row], rowCount: 1 };
    }
    if (text.includes('FROM ai_messages WHERE conversation_id=$1') && text.includes('ORDER BY created_at DESC')) {
      const rows = messages
        .filter((item) => item.conversation_id === values[0])
        .sort((left, right) => left.created_at.getTime() - right.created_at.getTime())
        .slice(-(Number(values[1]) || 12));
      return { rows, rowCount: rows.length };
    }
    if (text.startsWith('UPDATE ai_messages SET conversation_id=$1 WHERE conversation_id=$2')) {
      let count = 0;
      for (const message of messages) {
        if (message.conversation_id === values[1]) {
          message.conversation_id = String(values[0]);
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (text.includes('FROM ai_messages WHERE conversation_id=$1')) {
      const rows = messages
        .filter((item) => item.conversation_id === values[0])
        .sort((left, right) => left.created_at.getTime() - right.created_at.getTime());
      return { rows, rowCount: rows.length };
    }
    if (text.startsWith('DELETE FROM ai_messages WHERE id=')) {
      const index = messages.findIndex((item) => item.id === values[0]);
      if (index >= 0) messages.splice(index, 1);
      return { rows: [], rowCount: index >= 0 ? 1 : 0 };
    }
    if (text.includes('FROM ai_messages WHERE id=$1 AND conversation_id=$2')) {
      const row = messages.find((item) => item.id === values[0] && item.conversation_id === values[1]);
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (text.startsWith('INSERT INTO ai_usage_logs')) {
      usage.push(values);
      return { rows: [], rowCount: 1 };
    }
    if (text.startsWith('INSERT INTO ai_feedback')) {
      const row = {
        id: randomUUID(),
        conversation_id: values[0],
        message_id: values[1] ?? null,
        rating: values[4],
        created_at: new Date(),
      };
      feedback.push(row);
      return { rows: [row], rowCount: 1 };
    }
    throw new Error(`Unhandled SQL: ${text}`);
  };

  return {
    db: {
      query,
      transaction: async (work: (client: { query: typeof query }) => Promise<unknown>) => work({ query }),
    } as unknown as Postgres,
    usage,
    feedback,
    conversations,
    messages,
  };
}
