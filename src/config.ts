/**
 * 运行时环境与敏感入口门禁（B4.1）。
 *
 * 规则只有一套，所有入口都问这里，不再各自判断：
 *   · BBS_ENV 只认精确的 local / production；缺失、拼错、大小写不对一律 invalid。
 *   · invalid 时读帖照常，发帖、举报、删帖、审核台全部关闭——没有“自动降级成可写”。
 *   · production 拒绝已知本地默认值、占位值、Turnstile 官方测试密钥（1x/2x/3x 开头），
 *     并检查长度、可打印字符和 ADMIN_KEY / AUTH_SALT 相互独立。
 *   · 返回的 reason 只进服务端日志，页面上只出现固定 503 文案，不含配置细节。
 */
import type { Env } from './env';

export type RuntimeMode = 'local' | 'production' | 'invalid';

export interface Gate {
  open: boolean;
  reason: string;
}

const LOCAL_SALT = 'local-dev-only-insecure-salt';
const LOCAL_ADMIN_KEY = 'local-only-admin-key-not-a-real-secret';
const PLACEHOLDER = /PLACEHOLDER/i;
const PRINTABLE = /^[\x21-\x7E]+$/;
/** Turnstile 正式密钥形如 0x...；测试密钥是 1x / 2x / 3x 开头。 */
const TURNSTILE_REAL = /^0x[A-Za-z0-9_-]{18,}$/;
const TURNSTILE_TEST = /^[123]x/;

const open = (): Gate => ({ open: true, reason: '' });
const closed = (reason: string): Gate => ({ open: false, reason });

function value(raw: string | undefined): string {
  return (raw ?? '').trim();
}

export function runtimeMode(env: Env): RuntimeMode {
  if (env.BBS_ENV === 'local') return 'local';
  if (env.BBS_ENV === 'production') return 'production';
  return 'invalid';
}

export function isProduction(env: Env): boolean {
  return runtimeMode(env) === 'production';
}

/** 本地默认值只在 local 下允许；占位值在任何环境都不该当秘密用。 */
function knownLocal(v: string): boolean {
  return v === LOCAL_SALT || v === LOCAL_ADMIN_KEY;
}

function secretProblem(raw: string | undefined, minLength: number, mode: RuntimeMode, label: string): string {
  const v = value(raw);
  if (!v) return `${label} 缺失`;
  if (PLACEHOLDER.test(v)) return `${label} 仍是占位值`;
  if (mode === 'production' && knownLocal(v)) return `${label} 使用了本地默认值`;
  if (!PRINTABLE.test(v)) return `${label} 含空白或控制字符`;
  if (mode === 'production' && v.length < minLength) return `${label} 长度不足 ${minLength}`;
  return '';
}

function turnstileProblem(raw: string | undefined, mode: RuntimeMode, label: string): string {
  const v = value(raw);
  if (!v) return `${label} 缺失`;
  if (PLACEHOLDER.test(v)) return `${label} 仍是占位值`;
  if (mode === 'production') {
    if (TURNSTILE_TEST.test(v)) return `${label} 使用了 Turnstile 测试密钥`;
    if (!TURNSTILE_REAL.test(v)) return `${label} 不是正式的 0x 密钥格式`;
  }
  return '';
}

/** 访客身份盐：举报、删帖、发帖都依赖它。 */
export function saltGate(env: Env): Gate {
  const mode = runtimeMode(env);
  if (mode === 'invalid') return closed('BBS_ENV 缺失或未知');
  const problem = secretProblem(env.AUTH_SALT, 32, mode, 'AUTH_SALT');
  return problem ? closed(problem) : open();
}

/** 发帖门禁：盐 + Turnstile 两件套，缺一不可；Turnstile 不可用不等于可以绕过。 */
export function writesEnabled(env: Env): Gate {
  const mode = runtimeMode(env);
  if (mode === 'invalid') return closed('BBS_ENV 缺失或未知');
  const saltProblem = secretProblem(env.AUTH_SALT, 32, mode, 'AUTH_SALT');
  if (saltProblem) return closed(saltProblem);
  const siteProblem = turnstileProblem(env.TURNSTILE_SITEKEY, mode, 'TURNSTILE_SITEKEY');
  if (siteProblem) return closed(siteProblem);
  const secretProblemText = turnstileProblem(env.TURNSTILE_SECRET, mode, 'TURNSTILE_SECRET');
  if (secretProblemText) return closed(secretProblemText);
  return open();
}

/** 审核台门禁：管理员口令 + 登录限流要用的盐；与发帖门禁相互独立。 */
export function adminEnabled(env: Env): Gate {
  const mode = runtimeMode(env);
  if (mode === 'invalid') return closed('BBS_ENV 缺失或未知');
  const saltProblem = secretProblem(env.AUTH_SALT, 32, mode, 'AUTH_SALT');
  if (saltProblem) return closed(saltProblem);
  const adminProblem = secretProblem(env.ADMIN_KEY, 24, mode, 'ADMIN_KEY');
  if (adminProblem) return closed(adminProblem);
  if (value(env.ADMIN_KEY) === value(env.AUTH_SALT)) return closed('ADMIN_KEY 与 AUTH_SALT 不能相同');
  return open();
}

/** 生产强制 Secure；本地 http 下不加，否则浏览器不存、这条路径就测不到。 */
export function secureCookies(env: Env, request: Request): boolean {
  return isProduction(env) || new URL(request.url).protocol === 'https:';
}

/** 举报与作者删帖：不经过 Turnstile，但同样需要合法环境与身份盐。 */
export function reportsEnabled(env: Env): Gate {
  return saltGate(env);
}

export function deletesEnabled(env: Env): Gate {
  return saltGate(env);
}
