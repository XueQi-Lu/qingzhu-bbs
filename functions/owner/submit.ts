import type { Ctx } from '../../src/env';
import { handleOwnerSubmit } from '../../src/owner';

/** 站长在公开页发主题/回复：只认 bbs_owner 会话，固定署名。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleOwnerSubmit(env, request);
