"use client";

/** Minimal QR Code encoder: byte mode, error correction level L, versions 1-10. */

export type QrMatrix = { size: number; version: number; modules: boolean[][] };

const TOTAL_CODEWORDS = [26, 44, 70, 100, 134, 172, 196, 242, 292, 346];
const ECC_PER_BLOCK = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4];
const MAX_VERSION = 10;

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let value = 1;
  for (let index = 0; index < 255; index += 1) {
    EXP[index] = value;
    LOG[value] = index;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let index = 255; index < 512; index += 1) {
    EXP[index] = EXP[index - 255];
  }
}

function multiply(left: number, right: number) {
  if (left === 0 || right === 0) return 0;
  return EXP[LOG[left] + LOG[right]];
}

function generator(degree: number) {
  let polynomial = [1];
  for (let step = 0; step < degree; step += 1) {
    const next = new Array<number>(polynomial.length + 1).fill(0);
    for (let index = 0; index < polynomial.length; index += 1) {
      next[index] ^= multiply(polynomial[index], EXP[step]);
      next[index + 1] ^= polynomial[index];
    }
    polynomial = next;
  }
  return polynomial;
}

function remainder(data: number[], degree: number) {
  const divisor = generator(degree);
  const work = new Array<number>(data.length + degree).fill(0);
  for (let index = 0; index < data.length; index += 1) {
    work[data.length - 1 - index + degree] = data[index];
  }
  for (let exponent = work.length - 1; exponent >= degree; exponent -= 1) {
    const factor = work[exponent];
    if (factor === 0) continue;
    for (let index = 0; index <= degree; index += 1) {
      work[exponent - degree + index] ^= multiply(divisor[index], factor);
    }
  }
  return Array.from({ length: degree }, (_, index) => work[degree - 1 - index]);
}

function dataCapacityBits(version: number) {
  return (
    (TOTAL_CODEWORDS[version - 1] -
      ECC_PER_BLOCK[version - 1] * BLOCKS[version - 1]) *
    8
  );
}

function chooseVersion(length: number) {
  for (let version = 1; version <= MAX_VERSION; version += 1) {
    const countBits = version <= 9 ? 8 : 16;
    if (4 + countBits + length * 8 <= dataCapacityBits(version)) {
      return version;
    }
  }
  return undefined;
}

function dataCodewords(bytes: Uint8Array, version: number) {
  const capacity = dataCapacityBits(version);
  const countBits = version <= 9 ? 8 : 16;
  const bits: number[] = [];
  const append = (value: number, length: number) => {
    for (let shift = length - 1; shift >= 0; shift -= 1) {
      bits.push((value >>> shift) & 1);
    }
  };
  append(0b0100, 4);
  append(bytes.length, countBits);
  for (const byte of bytes) append(byte, 8);
  for (let index = 0; index < 4 && bits.length < capacity; index += 1) {
    bits.push(0);
  }
  while (bits.length % 8 !== 0) bits.push(0);
  let pad = 0xec;
  while (bits.length < capacity) {
    append(pad, 8);
    pad = pad === 0xec ? 0x11 : 0xec;
  }
  const codewords: number[] = [];
  for (let index = 0; index < bits.length; index += 8) {
    let byte = 0;
    for (let offset = 0; offset < 8; offset += 1) {
      byte = (byte << 1) | bits[index + offset];
    }
    codewords.push(byte);
  }
  return codewords;
}

function interleave(data: number[], version: number) {
  const blocks = BLOCKS[version - 1];
  const eccLength = ECC_PER_BLOCK[version - 1];
  const total = TOTAL_CODEWORDS[version - 1];
  const shortBlocks = blocks - (total % blocks);
  const shortLength = Math.floor(total / blocks) - eccLength;
  const dataBlocks: number[][] = [];
  const eccBlocks: number[][] = [];
  let offset = 0;
  for (let block = 0; block < blocks; block += 1) {
    const length = shortLength + (block < shortBlocks ? 0 : 1);
    const values = data.slice(offset, offset + length);
    offset += length;
    dataBlocks.push(values);
    eccBlocks.push(remainder(values, eccLength));
  }
  const result: number[] = [];
  const longest = Math.max(...dataBlocks.map((block) => block.length));
  for (let index = 0; index < longest; index += 1) {
    for (const block of dataBlocks) {
      if (index < block.length) result.push(block[index]);
    }
  }
  for (let index = 0; index < eccLength; index += 1) {
    for (const block of eccBlocks) result.push(block[index]);
  }
  return result;
}

function alignmentPositions(version: number) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (
    let position = version * 4 + 10;
    positions.length < count;
    position -= step
  ) {
    positions.splice(1, 0, position);
  }
  return positions;
}

export function encodeQr(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const version = chooseVersion(bytes.length);
  if (version === undefined) throw new Error("QR payload is too long");
  const size = 17 + 4 * version;
  const codewords = interleave(dataCodewords(bytes, version), version);
  const bits: number[] = [];
  for (const byte of codewords) {
    for (let shift = 7; shift >= 0; shift -= 1) bits.push((byte >>> shift) & 1);
  }
  const modules = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );
  const isFunction = Array.from({ length: size }, () =>
    new Array<boolean>(size).fill(false),
  );
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  for (let index = 0; index < size; index += 1) {
    set(6, index, index % 2 === 0);
    set(index, 6, index % 2 === 0);
  }
  const finder = (centerX: number, centerY: number) => {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        set(centerX + dx, centerY + dy, distance !== 2 && distance !== 4);
      }
    }
  };
  finder(3, 3);
  finder(size - 4, 3);
  finder(3, size - 4);

  const align = alignmentPositions(version);
  for (let row = 0; row < align.length; row += 1) {
    for (let column = 0; column < align.length; column += 1) {
      const last = align.length - 1;
      if (
        (row === 0 && column === 0) ||
        (row === 0 && column === last) ||
        (row === last && column === 0)
      ) {
        continue;
      }
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          set(
            align[column] + dx,
            align[row] + dy,
            Math.max(Math.abs(dx), Math.abs(dy)) !== 1,
          );
        }
      }
    }
  }

  const formatData = (1 << 3) | 0;
  let formatRem = formatData;
  for (let index = 0; index < 10; index += 1) {
    formatRem = (formatRem << 1) ^ ((formatRem >>> 9) * 0x537);
  }
  const formatBits = ((formatData << 10) | formatRem) ^ 0x5412;
  const formatBit = (index: number) => ((formatBits >>> index) & 1) !== 0;
  for (let index = 0; index <= 5; index += 1) {
    set(8, index, formatBit(index));
  }
  set(8, 7, formatBit(6));
  set(8, 8, formatBit(7));
  set(7, 8, formatBit(8));
  for (let index = 9; index < 15; index += 1) {
    set(14 - index, 8, formatBit(index));
  }
  for (let index = 0; index < 8; index += 1) {
    set(size - 1 - index, 8, formatBit(index));
  }
  for (let index = 8; index < 15; index += 1) {
    set(8, size - 15 + index, formatBit(index));
  }
  set(8, size - 8, true);

  if (version >= 7) {
    let versionRem = version;
    for (let index = 0; index < 12; index += 1) {
      versionRem = (versionRem << 1) ^ ((versionRem >>> 11) * 0x1f25);
    }
    const versionBits = (version << 12) | versionRem;
    for (let index = 0; index < 18; index += 1) {
      const dark = ((versionBits >>> index) & 1) !== 0;
      const a = size - 11 + (index % 3);
      const b = Math.floor(index / 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical += 1) {
      for (let pair = 0; pair < 2; pair += 1) {
        const x = right - pair;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vertical : vertical;
        if (!isFunction[y][x]) {
          modules[y][x] = bitIndex < bits.length && bits[bitIndex] === 1;
          bitIndex += 1;
        }
      }
    }
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (!isFunction[y][x] && (x + y) % 2 === 0) {
        modules[y][x] = !modules[y][x];
      }
    }
  }

  return { size, version, modules };
}
