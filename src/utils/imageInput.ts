const DEFAULT_MAX_EDGE = 1600;
const DEFAULT_QUALITY = 0.82;

/** True for files that can be handed to the image recognition endpoint. */
export const isImageFile = (file: File): boolean => file.type.startsWith('image/');

const blobToDataUrl = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('无法读取图片'));
    reader.readAsDataURL(blob);
  });

const loadImage = (file: File): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片无法解码'));
    };
    image.src = url;
  });

/**
 * Downscales a photo or screenshot to a bounded JPEG data URL before it is sent to the proxy.
 * Keeping the long edge small protects both the request size and the vision token budget.
 */
export async function fileToImageDataUrl(
  file: File,
  maxEdge: number = DEFAULT_MAX_EDGE,
  quality: number = DEFAULT_QUALITY
): Promise<string> {
  if (!isImageFile(file)) throw new Error('请选择图片文件');

  const limit = Number.isFinite(maxEdge) && maxEdge >= 320 ? Math.min(maxEdge, 2400) : DEFAULT_MAX_EDGE;
  const jpegQuality = Number.isFinite(quality) ? Math.min(Math.max(quality, 0.4), 0.95) : DEFAULT_QUALITY;

  const image = await loadImage(file);
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('图片尺寸无效');

  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  const context = canvas.getContext('2d');
  if (!context) throw new Error('浏览器不支持图片压缩');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error('图片压缩失败'));
    }, 'image/jpeg', jpegQuality);
  });

  return blobToDataUrl(blob);
}
