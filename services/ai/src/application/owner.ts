import { createHash, randomBytes } from 'node:crypto';
import type { Request } from 'express';
import { readAuthContext } from '@arcade/service-auth';
import type { Postgres } from '../adapters/postgres';
import { AiError } from '../http/app';

export type ChatOwner = {
  userId: string | null;
  sessionId: string | null;
  rateKey: string;
};

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function createSessionToken(): string {
  return randomBytes(32).toString('hex');
}

export async function resolveOwner(db: Postgres, request: Request, createIfMissing = false): Promise<ChatOwner> {
  const auth = readAuthContext(request);
  const rawToken = request.header('x-ai-session')?.trim() ?? '';
  let sessionId: string | null = null;

  if (rawToken) {
    const hash = hashSessionToken(rawToken);
    const existing = (await db.query<{ id: string }>(
      'SELECT id FROM ai_guest_sessions WHERE token_hash=$1',
      [hash],
    )).rows[0];
    if (existing) {
      sessionId = existing.id;
      await db.query('UPDATE ai_guest_sessions SET last_seen_at=now() WHERE id=$1', [sessionId]);
    } else if (!auth?.subject) {
      throw new AiError(401, 'AI_SESSION_INVALID', 'A valid guest chat session is required');
    }
  }

  if (auth?.subject) {
    if (sessionId) {
      await db.query(
        `UPDATE ai_conversations
         SET user_id=$1
         WHERE session_id=$2 AND user_id IS NULL`,
        [auth.subject, sessionId],
      );
    }
    return { userId: auth.subject, sessionId, rateKey: `user:${auth.subject}` };
  }

  if (!sessionId) {
    if (!createIfMissing) {
      throw new AiError(401, 'AI_SESSION_REQUIRED', 'A guest chat session is required');
    }
    throw new AiError(401, 'AI_SESSION_REQUIRED', 'A guest chat session is required');
  }

  return { userId: null, sessionId, rateKey: `session:${sessionId}` };
}

export function ownsConversation(
  owner: ChatOwner,
  conversation: { user_id: string | null; session_id: string | null },
): boolean {
  if (owner.userId) return conversation.user_id === owner.userId;
  return Boolean(owner.sessionId && conversation.session_id === owner.sessionId && !conversation.user_id);
}
