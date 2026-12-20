export const PICTURE_COOLDOWN = 14 * 24 * 60 * 60 * 1000;
export function pictureChangeTime(value) {
    if (typeof value === 'number') return value;
    if (value?.toMillis) return value.toMillis();
    return 0;
}
export function pictureWait(value, now = Date.now()) {
    const time = pictureChangeTime(value);
    return time ? Math.max(0, time + PICTURE_COOLDOWN - now) : 0;
}
export function pictureWaitText(ms) {
    const days = Math.ceil(ms / 86400000);
    return days === 1 ? '1 day' : days + ' days';
}

// Keep the stored image small enough for a profile document.
export async function prepareProfilePicture(file) {
    if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
        throw new Error('Choose a PNG, JPEG or WebP image.');
    if (file.size > 10 * 1024 * 1024) throw new Error('Choose an image smaller than 10 MB.');
    const bitmap = await createImageBitmap(file);
    try {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 96;
        const ctx = canvas.getContext('2d');
        const side = Math.min(bitmap.width, bitmap.height);
        ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
        let data = canvas.toDataURL('image/webp', .72);
        if (data.length > 16000) data = canvas.toDataURL('image/webp', .35);
        if (!data.startsWith('data:image/webp;') || data.length > 16000)
            throw new Error('This image could not be compressed. Try a simpler picture.');
        return data;
    } finally { bitmap.close(); }
}
