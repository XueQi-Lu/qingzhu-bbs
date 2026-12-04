import type { Ctx } from '../src/env';
import { handleEdit } from '../src/edit';

/** 作者编辑：GET 表单 / POST 保存，身份是签名访客 cookie。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleEdit(env, request);
