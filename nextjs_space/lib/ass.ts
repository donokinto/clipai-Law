import { generatePresignedUploadUrl, getFileUrl } from './s3';
import type { Segment } from './transcribe';

// Per-template subtitle styling. Colors in ASS are &HAABBGGRR (alpha,blue,green,red).
interface AssStyle {
  fontName: string;
  fontSize: number;
  primary: string;   // caption fill
  outline: string;   // outline color
  back: string;      // shadow/box color
  bold: number;
  borderStyle: number; // 1 outline, 3 opaque box
  marginV: number;
  hookColor: string;
}

// hex #rrggbb -> ASS &HAABBGGRR
function toAss(hex: string, alpha = '00'): string {
  const h = hex.replace('#', '');
  const r = h.slice(0, 2), g = h.slice(2, 4), b = h.slice(4, 6);
  return `&H${alpha}${b}${g}${r}`.toUpperCase();
}

const STYLES: Record<string, AssStyle> = {
  gaming:        { fontName: 'Arial Black', fontSize: 72, primary: toAss('#fbbf24'), outline: toAss('#000000'), back: toAss('#000000','80'), bold: -1, borderStyle: 1, marginV: 220, hookColor: toAss('#ef4444') },
  'podcast-viral': { fontName: 'Arial', fontSize: 64, primary: toAss('#ffffff'), outline: toAss('#000000'), back: toAss('#000000','A0'), bold: -1, borderStyle: 1, marginV: 220, hookColor: toAss('#ffffff') },
  minimal:       { fontName: 'Arial', fontSize: 60, primary: toAss('#ffffff'), outline: toAss('#000000'), back: toAss('#000000','60'), bold: -1, borderStyle: 3, marginV: 200, hookColor: toAss('#ffffff') },
  bisnis:        { fontName: 'Arial', fontSize: 60, primary: toAss('#dbeafe'), outline: toAss('#1e3a8a'), back: toAss('#000000','80'), bold: -1, borderStyle: 1, marginV: 210, hookColor: toAss('#3b82f6') },
  motivasi:      { fontName: 'Arial Black', fontSize: 66, primary: toAss('#fef3c7'), outline: toAss('#92400e'), back: toAss('#000000','70'), bold: -1, borderStyle: 1, marginV: 220, hookColor: toAss('#f59e0b') },
  horor:         { fontName: 'Arial Black', fontSize: 64, primary: toAss('#fca5a5'), outline: toAss('#000000'), back: toAss('#000000','A0'), bold: -1, borderStyle: 1, marginV: 220, hookColor: toAss('#7f1d1d') },
  terkini:       { fontName: 'Arial', fontSize: 58, primary: toAss('#ffffff'), outline: toAss('#000000'), back: toAss('#dc2626','20'), bold: -1, borderStyle: 3, marginV: 180, hookColor: toAss('#dc2626') },
  dakwah:        { fontName: 'Arial', fontSize: 60, primary: toAss('#bbf7d0'), outline: toAss('#14532d'), back: toAss('#000000','80'), bold: -1, borderStyle: 1, marginV: 210, hookColor: toAss('#15803d') },
  sinematik:     { fontName: 'Arial', fontSize: 58, primary: toAss('#c4b5fd'), outline: toAss('#000000'), back: toAss('#000000','90'), bold: 0, borderStyle: 1, marginV: 230, hookColor: toAss('#c4b5fd') },
  edukasi:       { fontName: 'Arial', fontSize: 60, primary: toAss('#e0f2fe'), outline: toAss('#075985'), back: toAss('#000000','70'), bold: -1, borderStyle: 1, marginV: 210, hookColor: toAss('#0284c7') },
};

function fmtTime(sec: number): string {
  if (sec < 0) sec = 0;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function escapeText(t: string): string {
  return t.replace(/\n/g, ' ').replace(/\{/g, '(').replace(/\}/g, ')').trim();
}

/**
 * Build an .ass subtitle file for a clip.
 * @param segments segments relative to clip start (0-based)
 * @param clipDuration clip length in seconds
 * @param template template id
 * @param hook optional hook text shown for the first ~2.5s
 * @param enableSubtitle whether to render spoken captions
 * @param enableHook whether to render the hook overlay
 */
export function buildAss(
  segments: Segment[],
  clipDuration: number,
  template: string,
  hook: string,
  enableSubtitle: boolean,
  enableHook: boolean
): string {
  const st = STYLES[template] ?? STYLES.minimal;
  const W = 1080, H = 1920;

  const header = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${st.fontName},${st.fontSize},${st.primary},${st.primary},${st.outline},${st.back},${st.bold},0,0,0,100,100,0,0,${st.borderStyle},4,2,2,80,80,${st.marginV},1
Style: Hook,${st.fontName},80,${st.hookColor},${st.hookColor},${toAss('#000000')},${toAss('#000000','60')},-1,0,0,0,100,100,0,0,1,5,2,8,110,110,230,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const lines: string[] = [];

  if (enableHook && hook && hook.trim()) {
    const hookText = escapeText(hook).toUpperCase();
    const end = Math.min(2.6, clipDuration);
    lines.push(`Dialogue: 1,${fmtTime(0)},${fmtTime(end)},Hook,,0,0,0,,{\\fad(200,200)}${hookText}`);
  }

  if (enableSubtitle) {
    for (const s of segments) {
      const start = Math.max(0, s.start);
      const end = Math.min(clipDuration, s.end);
      if (end <= start) continue;
      const text = escapeText(s.text);
      if (!text) continue;
      lines.push(`Dialogue: 0,${fmtTime(start)},${fmtTime(end)},Cap,,0,0,0,,{\\fad(80,80)}${text}`);
    }
  }

  return header + lines.join('\n') + '\n';
}

/** Upload an .ass string to S3 public and return its public URL. */
export async function uploadAss(content: string, name: string): Promise<string> {
  const { uploadUrl, cloud_storage_path } = await generatePresignedUploadUrl(name, 'text/plain', true);
  await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: content });
  return getFileUrl(cloud_storage_path, 'text/plain', true);
}
