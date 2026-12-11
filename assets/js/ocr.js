import { normalizeOcrDraft } from './shared-core.js';

export { normalizeOcrDraft };

/**
 * Compute target canvas dimensions preserving aspect ratio without upscaling small images.
 */
export function computeResizeDimensions(width, height, maxDim = 1024) {
  const w = Number(width);
  const h = Number(height);
  const max = Number(maxDim);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
    return { width: 0, height: 0 };
  }
  if (!Number.isFinite(max) || max <= 0 || Math.max(w, h) <= max) {
    return { width: Math.round(w), height: Math.round(h) };
  }
  const scale = max / Math.max(w, h);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale))
  };
}

function loadImageViaDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('未能讀取圖片檔案'));
    reader.onload = () => {
      const img = new Image();
      img.onload = () => resolve({ source: img, width: img.naturalWidth || img.width, height: img.naturalHeight || img.height, cleanup: null });
      img.onerror = () => reject(new Error('圖片格式不支援或檔案已損毀'));
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

async function decodeImageFile(file) {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      return {
        source: bmp,
        width: bmp.width,
        height: bmp.height,
        cleanup: () => {
          if (typeof bmp.close === 'function') bmp.close();
        }
      };
    } catch (_) {
      // Fallback for formats/devices where createImageBitmap fails (e.g., certain iOS EXIF screenshots)
    }
  }
  return loadImageViaDataUrl(file);
}

/**
 * Downscale receipt/screenshot File on an offscreen canvas and return compact JPEG base64 (~120-220KB).
 */
export async function compressImageToBase64(file, { maxDim = 1024, quality = 0.72 } = {}) {
  if (!file) {
    throw new Error('請選擇收據或截圖圖片');
  }
  const decoded = await decodeImageFile(file);
  try {
    const { width, height } = computeResizeDimensions(decoded.width, decoded.height, maxDim);
    if (!width || !height) {
      throw new Error('無法取得圖片尺寸');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('瀏覽器不支援畫布影像處理');
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const commaIdx = dataUrl.indexOf(',');
    const imageBase64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const approxBytes = Math.round((imageBase64.length * 3) / 4);

    return {
      imageBase64,
      mimeType: 'image/jpeg',
      width,
      height,
      approxBytes
    };
  } finally {
    if (decoded && typeof decoded.cleanup === 'function') {
      decoded.cleanup();
    }
  }
}
