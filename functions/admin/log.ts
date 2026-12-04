import type { Ctx } from '../../src/env';
import { handleAdminLog } from '../../src/admin-log';

/** 管理日志：只读最近 100 条 mod_log。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleAdminLog(env, request);
