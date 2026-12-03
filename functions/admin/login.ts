import type { Ctx } from '../../src/env';
import { handleLogin } from '../../src/admin';

/** GET 给登录页，POST 验口令；口令与失败计数都在 src/admin.ts 里。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleLogin(env, request);
