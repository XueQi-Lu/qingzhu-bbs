/**
 * 站长写入的唯一 SQL 入口（B5.1）。
 *
 * /admin/write、/owner/submit 以及后续后台内容操作都从这里落库，
 * 避免同一署名在不同模块写出不同的 author_hash / author_role。
 * 权限校验不在本模块：调用方必须先验证服务端管理员会话。
 */
import type { D1Database } from '@cloudflare/workers-types';
import { OWNER_HASH, OWNER_NAME } from './owner-identity';

export interface OwnerPostInput {
  boardId: string;
  title: string;
  body: string;
  ipHash: string;
  nowIso: string;
  pinned: boolean;
  featured: boolean;
}

export interface OwnerReplyInput {
  postId: number;
  parentId: number;
  body: string;
  ipHash: string;
  nowIso: string;
}

export interface AnonymousPostInput {
  boardId: string;
  title: string;
  body: string;
  authorName: string;
  authorHash: string;
  flags: string | null;
  flagLevel: number;
  ipHash: string;
  nowIso: string;
  actorName: string;
}

/** 发主题：正文直接 approved，角色固定 owner；内容与日志同一批写入。 */
export async function publishOwnerPost(db: D1Database, input: OwnerPostInput): Promise<number> {
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO posts (board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, nick_hash, status, created_at, approved_at, pinned, featured, flags, flag_level)
         VALUES (?1, ?2, NULL, ?3, ?4, ?5, 'owner', ?6, NULL, 'approved', ?7, ?7, ?8, ?9, NULL, 0)`,
      )
      .bind(input.boardId, input.title, input.body, OWNER_NAME, OWNER_HASH, input.ipHash, input.nowIso, input.pinned ? 1 : 0, input.featured ? 1 : 0),
    db
      .prepare(
        `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
         VALUES ('owner_publish', 'post', last_insert_rowid(), 'admin', ?3, 'owner', ?1, ?2)`,
      )
      .bind(input.nowIso, input.ipHash, OWNER_NAME),
  ]);
  return Number(insert?.meta.last_row_id ?? 0);
}

/**
 * 后台匿名暖场帖：作者角色仍是 visitor，显示名由随机访客 id 生成，
 * 公开页与普通匿名帖完全一致；后台动作不走访客限流与待审队列。
 */
export async function publishAnonymousPost(db: D1Database, input: AnonymousPostInput): Promise<number> {
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO posts (board_id, title, slug, body_md, author_name, author_hash, author_role, ip_hash, nick_hash, status, created_at, approved_at, pinned, featured, flags, flag_level)
         VALUES (?1, ?2, NULL, ?3, ?4, ?5, 'visitor', ?6, NULL, 'approved', ?7, ?7, 0, 0, ?8, ?9)`,
      )
      .bind(input.boardId, input.title, input.body, input.authorName, input.authorHash, input.ipHash, input.nowIso, input.flags, input.flagLevel),
    db
      .prepare(
        `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
         VALUES ('anonymous_publish', 'post', last_insert_rowid(), 'admin', ?3, 'admin_warmup', ?1, ?2)`,
      )
      .bind(input.nowIso, input.ipHash, input.actorName),
  ]);
  return Number(insert?.meta.last_row_id ?? 0);
}

/** 回帖：角色固定 owner；楼层计数与 owner_reply 日志同一个 batch。 */
export async function publishOwnerReply(db: D1Database, input: OwnerReplyInput): Promise<number> {
  const [insert] = await db.batch([
    db
      .prepare(
        `INSERT INTO replies (post_id, parent_reply_id, body_md, author_name, author_hash, author_role, ip_hash, nick_hash, status, created_at, approved_at, flags, flag_level)
         VALUES (?1, ?2, ?3, ?4, ?5, 'owner', ?6, NULL, 'approved', ?7, ?7, NULL, 0)`,
      )
      .bind(input.postId, input.parentId || null, input.body, OWNER_NAME, OWNER_HASH, input.ipHash, input.nowIso),
    db.prepare(
      `UPDATE posts SET
          reply_count = (SELECT COUNT(*) FROM replies WHERE post_id = posts.id AND status = 'approved'),
          last_reply_at = (SELECT MAX(created_at) FROM replies WHERE post_id = posts.id AND status = 'approved')
        WHERE id = (SELECT post_id FROM replies WHERE id = last_insert_rowid())`,
    ),
    db
      .prepare(
        `INSERT INTO mod_log (action, target_type, target_id, actor, actor_name, reason, created_at, ip_hash)
         VALUES ('owner_reply', 'reply', last_insert_rowid(), 'admin', ?3, 'owner', ?1, ?2)`,
      )
      .bind(input.nowIso, input.ipHash, OWNER_NAME),
  ]);
  return Number(insert?.meta.last_row_id ?? 0);
}
