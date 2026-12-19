import { decode, encode } from 'fast-png';

// An invite has four digits. The build draws all ten possibilities for each
// position over the correct slice of terrain so this needs no Worker fonts.
export function invitePng(background, sheet, code) {
  const image = decode(background);
  const digits = decode(sheet);
  const stride = 72 * 4;
  for (let slot = 0; slot < 4; slot++) {
    for (let y = 0; y < 140; y++) {
      const from = ((Number(code[slot]) * 140 + y) * digits.width + slot * 72) * 4;
      const to = ((387 + y) * image.width + 564 + slot * 72) * 4;
      image.data.set(digits.data.subarray(from, from + stride), to);
    }
  }
  return encode(image, { zlib: { level: 1 } });
}
