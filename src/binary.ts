// 与 personal-site/src/binary.ts 同源的连续 0/1 生成器。
// 32 位哈希逐位取 0/1；不用线性公式，否则整行会出现恒定为 0 的带子。
export const binaryChars = (length: number): string =>
  Array.from({ length }, (_, i) => {
    let x = Math.imul(i + 1, 0x9e3779b1);
    x = Math.imul(x ^ (x >>> 15), 0x2545f491);
    return (x ^ (x >>> 13)) & 1 ? '1' : '0';
  }).join('');
