import type { Ctx } from '../../src/env';
import { handleIdentity } from '../../src/admin-identity';

/** 公开站长身份开关：只接受本站 POST。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleIdentity(env, request);
