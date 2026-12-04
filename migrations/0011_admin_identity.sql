-- 0011_admin_identity.sql — 作者角色（B5.1）
--
-- 只记两种角色：visitor（匿名访客）与 owner（站长）。
-- 角色是展示与管理的依据，不是权限凭据；管理员权限仍由服务端会话验证。
-- 只能执行一次：ALTER TABLE ADD COLUMN。

ALTER TABLE posts   ADD COLUMN author_role TEXT NOT NULL DEFAULT 'visitor' CHECK (author_role IN ('visitor', 'owner'));
ALTER TABLE replies ADD COLUMN author_role TEXT NOT NULL DEFAULT 'visitor' CHECK (author_role IN ('visitor', 'owner'));

CREATE INDEX IF NOT EXISTS posts_role_created   ON posts(author_role, created_at);
CREATE INDEX IF NOT EXISTS replies_role_created ON replies(author_role, created_at);

-- 历史站长内容的唯一证据是 mod_log 的 owner_publish / owner_reply。
-- 不按作者名字回填：名字可以相同，日志才是当时的操作记录。
UPDATE posts
   SET author_role = 'owner',
       author_name = 'Lu Xueqi',
       author_hash = 'owner'
 WHERE author_role = 'visitor'
   AND EXISTS (
     SELECT 1 FROM mod_log m
      WHERE m.action = 'owner_publish' AND m.target_type = 'post' AND m.target_id = posts.id
   );

UPDATE replies
   SET author_role = 'owner',
       author_name = 'Lu Xueqi',
       author_hash = 'owner'
 WHERE author_role = 'visitor'
   AND EXISTS (
     SELECT 1 FROM mod_log m
      WHERE m.action = 'owner_reply' AND m.target_type = 'reply' AND m.target_id = replies.id
   );
