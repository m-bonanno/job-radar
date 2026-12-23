import { PHOTO } from '../../../../shared/rules.ts';
import type { CvPicture } from '../../../../shared/types.ts';

// A profile's photo (#337), drawn here into the small square JPEG the server keeps: a canvas writes none of the file's
// hidden data (the place where a phone took it, say).

const NOT_A_PHOTO = "Non è un'immagine che posso usare: scegli una foto JPEG, PNG o WebP.";

/** The largest square of a picture: in the middle across, near the top when it is tall, where the face is */
export function squareOf(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.min(width, height);
  return { x: Math.floor((width - side) / 2), y: Math.floor((height - side) / 4), side };
}

/** The side it is drawn at: within what the server keeps, a small one enlarged */
export const drawnSide = (side: number): number => Math.min(PHOTO.maxSide, Math.max(PHOTO.minSide, side));

/** The picture's square as a JPEG in base64, over white (the clear corners of a round portrait would come out black) */
function toJpeg(picture: ImageBitmap): string {
  const { x, y, side } = squareOf(picture.width, picture.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = drawnSide(side);
  const pen = canvas.getContext('2d')!;
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(picture, x, y, side, side, 0, 0, canvas.width, canvas.height);
  picture.close();
  const at = (quality: number) => canvas.toDataURL('image/jpeg', quality).split(',')[1]!;
  const jpeg = at(0.85);
  // Rarely, one all grain: base64 is 4 characters for 3 bytes
  return jpeg.length * 0.75 > PHOTO.maxBytes ? at(0.5) : jpeg;
}

/** A file chosen by the person, turned the way their phone meant */
export async function photoOfFile(file: File): Promise<string> {
  if (file.size > PHOTO.fileMb * 1024 * 1024) throw new Error(`Il file supera ${PHOTO.fileMb} MB`);
  const picture = await createImageBitmap(file).catch(() => {
    throw new Error(NOT_A_PHOTO);
  });
  return toJpeg(picture);
}

/** A picture found in the CV */
export async function photoOfCv({ width, height, rgba }: CvPicture): Promise<string> {
  const points = Uint8ClampedArray.from(atob(rgba), (c) => c.charCodeAt(0));
  return toJpeg(await createImageBitmap(new ImageData(points, width, height)));
}

/** The address of a JPEG in base64, for an image of the page */
export const jpegUrl = (jpeg: string): string => `data:image/jpeg;base64,${jpeg}`;
