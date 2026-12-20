import { runFfmpeg } from './ffmpeg';
import { generatePresignedUploadUrl, getFileUrl } from './s3';
import { buildAss, uploadAss } from './ass';
import type { Segment } from './transcribe';

const LLM_URL = 'https://apps.abacus.ai/v1/chat/completions';
const TEXT_MODEL = 'gpt-6.1-terra';
const IMAGE_MODEL = 'gpt-6.1-terra';

function apiKey() { return (process.env.ABACUSAI_API_KEY ?? '').trim(); }

export interface StudioScene {
  caption: string;      // short on-screen text (Indonesian)
  imagePrompt: string;  // English visual description for image generation
  duration: number;     // seconds
}

export interface StudioScript {
  title: string;
  hook: string;
  scenes: StudioScene[];
}

/** Ask the LLM to turn a topic/script into a vertical video storyboard. */
export async function generateStudioScript(
  topic: string,
  sceneCount: number,
  style: string
): Promise<StudioScript> {
  const prompt = `Kamu adalah sutradara konten video vertikal (9:16) viral untuk TikTok/Reels/Shorts.\n\nBuat storyboard video pendek dari ide/naskah berikut. Gaya video: "${style}".\n\nIDE/NASKAH:\n${topic}\n\nAturan:\n- Buat tepat ${sceneCount} scene.\n- Setiap scene punya \"caption\" (teks di layar, Bahasa Indonesia, singkat & menarik, maksimal 12 kata) dan \"image_prompt\" (deskripsi visual dalam Bahasa Inggris yang detail & sinematik untuk membuat gambar, sebutkan gaya, pencahayaan, komposisi vertikal).\n- \"duration\" tiap scene 3-7 detik (angka).\n- Buat juga \"title\" (judul video, Bahasa Indonesia) dan \"hook\" (kalimat pembuka super menarik, Bahasa Indonesia, maksimal 8 kata).\n- Alur harus mengalir seperti cerita/penjelasan yang nyambung antar scene.\n\nOutput HANYA JSON: {\"title\":\"...\",\"hook\":\"...\",\"scenes\":[{\"caption\":\"...\",\"image_prompt\":\"...\",\"duration\":5}]}`;

  const res = await fetch(LLM_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify({
      model: TEXT_MODEL,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      max_tokens: 4000,
    }),
  });
  if (!res.ok) throw new Error('Gagal membuat naskah video.');
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content ?? '{}';
  let parsed: any = {};
  try { parsed = JSON.parse(content); } catch { parsed = {}; }

  const scenesRaw = Array.isArray(parsed?.scenes) ? parsed.scenes : [];
  const scenes: StudioScene[] = scenesRaw.map((s: any) => ({
    caption: String(s?.caption ?? '').slice(0, 120),
    imagePrompt: String(s?.image_prompt ?? s?.imagePrompt ?? 'cinematic vertical shot'),
    duration: Math.max(3, Math.min(8, Number(s?.duration ?? 5))),
  })).filter((s: StudioScene) => s.imagePrompt);

  if (scenes.length === 0) throw new Error('AI tidak menghasilkan scene yang valid.');
  return {
    title: String(parsed?.title ?? 'Video Studio AI'),
    hook: String(parsed?.hook ?? ''),
    scenes,
  };
}

/** Generate one 9:16 image from a prompt; upload to S3; return public URL. */
export async function generateStudioImage(prompt: string, style: string): Promise<string> {
  const fullPrompt = `${prompt}. Style: ${style}. Vertical 9:16 composition, high detail, no text, no watermark.`;
  const res = await fetch(LLM_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify({
      model: IMAGE_MODEL,
      messages: [{ role: 'user', content: fullPrompt }],
      modalities: ['image'],
      image_config: { aspect_ratio: '9:16' },
    }),
  });
  if (!res.ok) {
    const e = await res.text().catch(() => '');
    throw new Error(`Gagal membuat gambar scene. ${e.slice(0, 120)}`);
  }
  const data = await res.json();
  const msg = data?.choices?.[0]?.message ?? {};
  // Possible shapes: message.images[].image_url.url, message.content array, data[].url
  let dataUrl: string | null = null;
  if (Array.isArray(msg?.images) && msg.images[0]) {
    dataUrl = msg.images[0]?.image_url?.url ?? msg.images[0]?.url ?? null;
  }
  if (!dataUrl && Array.isArray(msg?.content)) {
    for (const c of msg.content) {
      if (c?.image_url?.url) { dataUrl = c.image_url.url; break; }
    }
  }
  if (!dataUrl && Array.isArray(data?.data) && data.data[0]?.url) dataUrl = data.data[0].url;
  if (!dataUrl && Array.isArray(data?.data) && data.data[0]?.b64_json) {
    dataUrl = `data:image/png;base64,${data.data[0].b64_json}`;
  }
  if (!dataUrl) throw new Error('Respons gambar kosong dari AI.');

  // Convert data URL (or remote URL) to a buffer and upload to S3.
  let buffer: Buffer;
  let contentType = 'image/png';
  if (dataUrl.startsWith('data:')) {
    const match = dataUrl.match(/^data:([^;]+);base64,(.*)$/);
    if (!match) throw new Error('Format gambar tidak valid.');
    contentType = match[1] || 'image/png';
    buffer = Buffer.from(match[2], 'base64');
  } else {
    const imgRes = await fetch(dataUrl);
    const ab = await imgRes.arrayBuffer();
    buffer = Buffer.from(ab);
    contentType = imgRes.headers.get('content-type') ?? 'image/png';
  }
  const ext = contentType.includes('jpeg') ? 'jpg' : 'png';
  const { uploadUrl, cloud_storage_path } = await generatePresignedUploadUrl(`studio-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`, contentType, true);
  await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': contentType }, body: buffer });
  return getFileUrl(cloud_storage_path, contentType, true);
}

/** Build one Ken Burns (slow zoom) 1080x1920 segment from a still image. */
export async function buildSceneSegment(imageUrl: string, duration: number): Promise<string> {
  const frames = Math.round(duration * 30);
  // Upscale to reduce zoompan jitter, then animate a gentle zoom into 1080x1920.
  const vf = `scale=2160:3840:force_original_aspect_ratio=increase,crop=2160:3840,zoompan=z='min(zoom+0.0008,1.15)':d=${frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':fps=30:s=1080x1920,setsar=1,format=yuv420p`;
  const out = await runFfmpeg({
    input_files: { in_1: imageUrl },
    output_files: { out_1: 'seg.mp4' },
    ffmpeg_command: `-loop 1 -t ${duration} -i {{in_1}} -vf "${vf}" -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -r 30 {{out_1}}`,
    maxWaitSeconds: 240,
  });
  return out?.out_1 ?? '';
}

/** Concatenate scene segments, add silent audio, burn captions (.ass). */
export async function assembleStudioVideo(segmentUrls: string[], assUrl: string, totalDuration: number): Promise<string> {
  const N = segmentUrls.length;
  const inputs: Record<string, string> = {};
  const inputArgs: string[] = [];
  const concatLabels: string[] = [];
  segmentUrls.forEach((url, i) => {
    inputs[`in_${i + 1}`] = url;
    inputArgs.push(`-i {{in_${i + 1}}}`);
    concatLabels.push(`[${i}:v]`);
  });
  inputs['in_ass'] = assUrl;

  const filter = `${concatLabels.join('')}concat=n=${N}:v=1:a=0[cv];[cv]subtitles={{in_ass}}[vo]`;
  const command = `${inputArgs.join(' ')} -f lavfi -t ${totalDuration} -i anullsrc=channel_layout=stereo:sample_rate=44100 -filter_complex "${filter}" -map "[vo]" -map ${N}:a -c:v libx264 -preset veryfast -crf 23 -pix_fmt yuv420p -c:a aac -b:a 128k -shortest -movflags +faststart {{out_1}}`;

  const out = await runFfmpeg({
    input_files: inputs,
    output_files: { out_1: 'studio-final.mp4' },
    ffmpeg_command: command,
    maxWaitSeconds: 420,
  });
  return out?.out_1 ?? '';
}

/** Build caption segments from scenes (sequential timing) for the .ass. */
export function scenesToSegments(scenes: StudioScene[]): Segment[] {
  const segs: Segment[] = [];
  let t = 0;
  for (const sc of scenes) {
    segs.push({ start: t, end: t + sc.duration, text: sc.caption });
    t += sc.duration;
  }
  return segs;
}

export { buildAss, uploadAss };
