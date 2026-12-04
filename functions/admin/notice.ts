import type { Ctx } from '../../src/env';
import { handleNotice } from '../../src/admin-notice';

/** 公告：全站公告与分区公告独立管理。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleNotice(env, request);
