# ClipAI — AI Video Studio

Platform web untuk membuat konten video vertikal (9:16) secara otomatis dengan AI. Satu platform, dua mode:

## ✨ Fitur

### 1. AI Video Clipper
- Input dari link YouTube (transkrip) atau unggah video sendiri.
- AI memilih momen terbaik dari video panjang, memberi skor viral, judul, hook, dan alasan.
- Memotong jadi klip pendek 9:16 siap upload untuk Shorts / Reels / TikTok.
- Subtitle otomatis ter-burn + hook pembuka + template desain.
- Editor efek per-klip ("Ganti efek & desain"): ganti template, subtitle, dan hook lalu render ulang.

### 2. Studio AI Generator
- Cukup masukkan topik/ide → AI menyusun naskah + storyboard.
- Membuat gambar AI 9:16 untuk tiap scene, animasi Ken Burns, lalu digabung jadi video bercaption.
- Alur Auto-Pilot: Naskah → Visual → Animasi → Render.

## 🧱 Teknologi
- Web app modern (React / Next.js App Router, TypeScript, Tailwind CSS).
- Database PostgreSQL via Prisma.
- Pemrosesan video server-side (FFmpeg API).
- LLM untuk analisis transkrip, scoring, pembuatan naskah & gambar.
- Penyimpanan file via cloud storage (S3-compatible).

## 🚀 Menjalankan secara lokal
```bash
yarn install
# salin .env.example ke .env lalu isi kredensial Anda
yarn prisma generate
yarn prisma db push
yarn dev
```

## 🔑 Environment variables
Buat file `.env` (tidak di-commit) berisi minimal:
```
DATABASE_URL=...
ABACUSAI_API_KEY=...
AWS_BUCKET_NAME=...
AWS_FOLDER_PREFIX=...
```

## 📄 Lisensi
Hak milik — © Dimas Eka Pratama.
