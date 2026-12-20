const API_BASE = 'https://apps.abacus.ai/api';

function getApiKey() {
  return process.env.ABACUSAI_API_KEY ?? '';
}

export async function runFfmpeg(opts: {
  input_files: Record<string, string>;
  output_files: Record<string, string>;
  ffmpeg_command: string;
  maxWaitSeconds?: number;
}) {
  const res = await fetch(`${API_BASE}/createRunFfmpegCommandRequest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getApiKey()}` },
    body: JSON.stringify({
      input_files: opts.input_files,
      output_files: opts.output_files,
      ffmpeg_command: opts.ffmpeg_command,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'FFmpeg request failed' }));
    throw new Error(err?.error ?? 'FFmpeg request failed');
  }
  const { request_id } = await res.json();
  if (!request_id) throw new Error('No FFmpeg request_id');

  const maxAttempts = opts.maxWaitSeconds ?? 600;
  for (let i = 0; i < maxAttempts; i++) {
    await new Promise(r => setTimeout(r, 1500));
    const sr = await fetch(`${API_BASE}/getRunFfmpegCommandStatus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getApiKey()}` },
      body: JSON.stringify({ request_id }),
    });
    const data = await sr.json();
    const st = data?.status ?? 'FAILED';
    if (st === 'SUCCESS') return data?.result?.result as Record<string, string>;
    if (st === 'FAILED') throw new Error(data?.result?.error ?? 'FFmpeg failed');
  }
  throw new Error('FFmpeg timed out');
}
