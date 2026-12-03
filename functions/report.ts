import type { Ctx } from '../src/env';
import { handleReport, reportMethodNotAllowed } from '../src/reports';

/** GET 看举报表单，POST 提交；HEAD 由 _middleware 换成 GET。 */
export const onRequest = async ({ env, request }: Ctx): Promise<Response> => {
  if (request.method === 'GET' || request.method === 'POST') return handleReport(env, request);
  return reportMethodNotAllowed();
};
