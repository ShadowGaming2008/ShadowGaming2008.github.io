// ChatLoop stores small, resized images with their messages in Firestore.
export const MAX_IMAGE_BYTES = 96 * 1024;
const MAX_EXISTING_IMAGE_BYTES = 200 * 1024;
const TARGET_IMAGE_BYTES = 64 * 1024;
const MAX_IMAGE_DIMENSION = 1280;
const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const SOURCE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

export function isImageAttachment(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_EXISTING_IMAGE_BYTES / 3) * 4 + 32) return false;
    const match = /^data:image\/(webp|png|jpeg|gif);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
    return !!match && (match[1] !== 'gif' || match[2].length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4);
}

function loadImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
        image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('This image could not be opened.')); };
        image.src = url;
    });
}

function canvasBlob(canvas, quality) {
    return new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
}

function asDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('This image could not be read.'));
        reader.readAsDataURL(blob);
    });
}

export async function prepareImageAttachment(file) {
    if (!file || !SOURCE_TYPES.has(file.type)) throw new Error('Choose a PNG, JPEG, WebP, or GIF image.');
    if (file.type === 'image/gif') {
        if (file.size > MAX_IMAGE_BYTES) throw new Error('Choose a GIF smaller than 96 KiB, or use the GIF picker.');
        const data = await asDataUrl(file);
        if (isImageAttachment(data)) return data;
        throw new Error('This GIF could not be read.');
    }
    if (file.size > MAX_SOURCE_BYTES) throw new Error('Choose an image smaller than 15 MB.');
    const image = await loadImage(file);
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('This image has no dimensions.');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image resizing is unavailable in this browser.');
    let scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(image.naturalWidth, image.naturalHeight));
    for (let attempt = 0; attempt < 8; attempt++, scale *= 0.75) {
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        let best = null;
        for (const quality of [0.8, 0.65, 0.5, 0.35]) {
            const blob = await canvasBlob(canvas, quality);
            if (blob && blob.size <= MAX_IMAGE_BYTES) {
                // Prefer the highest quality that meets the target. Keep a
                // larger valid result if no quality meets the target.
                if (!best) best = blob;
                if (blob.size <= TARGET_IMAGE_BYTES) { best = blob; break; }
            }
            // Browsers without WebP encoding may return PNG, whose size is
            // independent of the quality setting.
            if (blob?.type === 'image/png') break;
        }
        if (best) {
            const data = await asDataUrl(best);
            if (isImageAttachment(data)) return data;
        }
    }
    throw new Error('This image could not be reduced to the upload limit.');
}
