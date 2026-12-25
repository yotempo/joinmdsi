import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import sharp from 'sharp';
import { DATA_DIR } from './db.js';

export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif'
]);

export const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 12 * 1024 * 1024, // 12 MB per image
    files: 20
  },
  fileFilter(_req, file, cb) {
    if (ALLOWED_MIME.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error(`Unsupported image format: ${file.mimetype}. Upload JPG, PNG, WebP, or AVIF.`));
    }
  }
});

/**
 * Optimizes an uploaded image buffer into full-size and thumbnail WebP files.
 * Automatically rotates based on EXIF, strips private EXIF GPS metadata, and optionally
 * applies the cohesive MDSI editorial color grade (balanced contrast, warm skin tones, crisp clarity).
 */
export async function processAndStorePhoto(buffer, { editorialEnhance = true } = {}) {
  await fs.mkdir(UPLOADS_DIR, { recursive: true });
  const id = crypto.randomUUID();
  const fullName = `${id}-full.webp`;
  const thumbName = `${id}-thumb.webp`;

  const fullPath = path.join(UPLOADS_DIR, fullName);
  const thumbPath = path.join(UPLOADS_DIR, thumbName);

  const buildPipeline = (maxDim) => {
    let pipe = sharp(buffer)
      .rotate()
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true });

    if (editorialEnhance) {
      // Subtle filmic contrast, warm midtone lift, and optical micro-clarity
      pipe = pipe
        .linear(1.04, -2)
        .modulate({ brightness: 1.01, saturation: 1.04 })
        .sharpen({ sigma: 0.9, m1: 0.8, m2: 1.5 });
    }
    return pipe;
  };

  const fullResult = await buildPipeline(1800)
    .webp({ quality: 85, effort: 4 })
    .toFile(fullPath);

  await buildPipeline(720)
    .webp({ quality: 80, effort: 4 })
    .toFile(thumbPath);

  return {
    url: `/uploads/${fullName}`,
    thumb_url: `/uploads/${thumbName}`,
    width: fullResult.width || 1600,
    height: fullResult.height || 900
  };
}

/**
 * Safely deletes uploaded photo files from DATA_DIR/uploads (ignores seeded assets).
 */
export async function deleteStoredPhotoFiles(photo) {
  if (!photo) return;
  for (const field of [photo.url, photo.thumb_url]) {
    if (typeof field !== 'string' || !field.startsWith('/uploads/')) continue;
    const filename = path.basename(field);
    const fullPath = path.join(UPLOADS_DIR, filename);
    try {
      await fs.unlink(fullPath);
    } catch {
      // Ignore already-deleted files
    }
  }
}
