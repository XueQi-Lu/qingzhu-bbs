/**
 * 只做一件事：把 HEAD 变成 GET 再剥掉响应体。
 * 实测（workerd 1.20261129.1，本地）：路由匹配发生在中间件之前、按原始方法挑处理器，
 * 所以 `next(new Request(..., {method:'GET'}))` 救不了只导出 onRequestGet 的页面，HEAD 仍是 404。
 * 页面路由因此改用通用 onRequest，HEAD 才会落到这里剥掉响应体。
 * 另：`public/_headers` 管不到 Functions 的响应，安全头在 src/render.ts 里自带。
 * Content-Length 交给平台按空体重算，不在这里手动改。
 */
export const onRequest = async (context: {
  request: Request;
  next: (req?: Request) => Promise<Response>;
}): Promise<Response> => {
  const { request, next } = context;
  if (request.method !== 'HEAD') return next();
  const response = await next(new Request(request.url, { method: 'GET', headers: request.headers }));
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};
