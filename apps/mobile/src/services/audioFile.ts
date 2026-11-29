import * as FileSystem from 'expo-file-system/legacy';

/** Mime type for a recorded voice note, from its file extension (expo-audio records .m4a). */
export function audioMimeTypeForUri(uri: string): string {
  const ext = uri.split('?')[0]!.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    case 'aac':
      return 'audio/aac';
    default:
      return 'audio/mp4'; // .m4a / .mp4 (AAC)
  }
}

/** Mime type for a captured kacha/purchase bill photo, from its file extension. */
export function imageMimeTypeForUri(uri: string): string {
  const ext = uri.split('?')[0]!.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
    case 'heif':
      return 'image/heic';
    default:
      return 'image/jpeg';
  }
}

/** Reads a local recording as base64 so it can be sent to the AI parser. */
export async function readFileBase64(uri: string): Promise<string | undefined> {
  try {
    const data = await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    return data.length > 0 ? data : undefined;
  } catch {
    return undefined;
  }
}
