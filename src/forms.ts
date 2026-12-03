/** 只收 urlencoded 的小工具：举报与删帖都用它，返回原因分明，路由才能回 415 / 413 而不是笼统的 400。 */
export type FormResult = { form: URLSearchParams } | { error: 'type' | 'size' };

export async function readUrlEncoded(request: Request, maxBytes: number): Promise<FormResult> {
  const type = (request.headers.get('Content-Type') ?? '').toLowerCase();
  if (!type.startsWith('application/x-www-form-urlencoded')) return { error: 'type' };
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) return { error: 'size' };
  return { form: new URLSearchParams(new TextDecoder('utf-8').decode(buf)) };
}
