import type { Ctx } from '../src/env';
import { handleDelete } from '../src/deletion';
import { postOnly } from '../src/render';

/** 作者删自己的帖：只认 POST，身份是签名访客 cookie。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method !== 'POST') return postOnly('/delete', '删帖入口只接受表单 POST。');
  return handleDelete(env, request);
};
