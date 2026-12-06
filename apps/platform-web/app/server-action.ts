'use server';
export async function echoProbe(_previous: { text: string; ok: boolean }, data: FormData) {
  const input = data.get('probe');
  if (typeof input !== 'string' || !input.trim() || input.length > 80) return { text: '请输入 1–80 字符的测试文本。', ok: false };
  return { text: `服务端已收到：${input.trim()}`, ok: true };
}
