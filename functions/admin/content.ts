import type { Ctx } from '../../src/env';
import { handleContent } from '../../src/admin-content';

/** 内容管理：GET 列表/编辑表单，POST 编辑、删除、置顶/精华。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => handleContent(env, request);
