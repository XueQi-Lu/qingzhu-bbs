import type { Ctx } from '../../src/env';
import { handleOwnerWrite } from '../../src/owner';

/** 站长发文：复用 /admin 会话，固定署名，直接放行。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleOwnerWrite(env, request);
