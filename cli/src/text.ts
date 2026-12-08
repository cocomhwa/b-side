// Small text helpers for the terminal: display width (Korean and other wide
// characters take two columns), fitting text into a column, colours.

/** How many terminal columns one character takes. */
function charWidth(code: number): number {
  if (code === 0) return 0;
  // Combining marks, zero-width characters, variation selectors.
  if ((code >= 0x300 && code <= 0x36f) || (code >= 0x200b && code <= 0x200f) || (code >= 0xfe00 && code <= 0xfe0f)) return 0;
  if (
    (code >= 0x1100 && code <= 0x115f) || // Hangul Jamo
    (code >= 0x2e80 && code <= 0xa4cf) || // CJK, Kana, …
    (code >= 0xac00 && code <= 0xd7a3) || // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) || // full-width forms
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1faff) || // emoji
    (code >= 0x20000 && code <= 0x3fffd)
  ) {
    return 2;
  }
  return 1;
}

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI, '');
}

/** Display width of plain text (no colour codes). */
export function width(text: string): number {
  let total = 0;
  for (const char of text) total += charWidth(char.codePointAt(0) ?? 0);
  return total;
}

/** Cuts plain text to at most `columns` wide, ending with … when it was cut. */
export function truncate(text: string, columns: number): string {
  if (columns <= 0) return '';
  if (width(text) <= columns) return text;
  let out = '';
  let used = 0;
  for (const char of text) {
    const w = charWidth(char.codePointAt(0) ?? 0);
    if (used + w > columns - 1) break;
    out += char;
    used += w;
  }
  return out + '…';
}

/** Cuts or pads plain text to exactly `columns` wide. */
export function fit(text: string, columns: number): string {
  const cut = truncate(text, columns);
  return cut + ' '.repeat(Math.max(0, columns - width(cut)));
}

/** Like `fit`, but the text sits at the right edge. */
export function fitRight(text: string, columns: number): string {
  const cut = truncate(text, columns);
  return ' '.repeat(Math.max(0, columns - width(cut))) + cut;
}

/** Breaks plain text into lines at most `columns` wide: at a space where it can, inside a word where it must. */
export function wrapText(text: string, columns: number): string[] {
  const max = Math.max(1, columns);
  const lines: string[] = [];
  let line = '';
  let used = 0;
  const end = () => {
    lines.push(line);
    line = '';
    used = 0;
  };
  for (const word of text.split(' ')) {
    let rest = word;
    if (line && used + 1 + width(rest) > max) end();
    if (line) {
      line += ' ';
      used += 1;
    }
    // A word wider than a whole line (or text without spaces, as in Japanese) is cut where the line ends.
    while (used === 0 && width(rest) > max) {
      let part = '';
      let size = 0;
      for (const char of rest) {
        const w = width(char);
        if (part && size + w > max) break;
        part += char;
        size += w;
      }
      lines.push(part);
      rest = rest.slice(part.length);
    }
    line += rest;
    used += width(rest);
  }
  lines.push(line);
  return lines;
}

/** Cuts or pads a line that may contain colour codes to exactly `columns` wide. */
export function padTo(line: string, columns: number): string {
  const cut = clip(line, columns);
  return cut + ' '.repeat(Math.max(0, columns - width(stripAnsi(cut))));
}

/**
 * Cuts a line that may contain colour codes to at most `columns` wide. Colour
 * codes are kept and take no room; colours are reset at the cut.
 */
export function clip(line: string, columns: number): string {
  if (width(stripAnsi(line)) <= columns) return line;
  let out = '';
  let used = 0;
  let index = 0;
  while (index < line.length) {
    ANSI.lastIndex = index;
    const match = ANSI.exec(line);
    if (match && match.index === index) {
      out += match[0];
      index += match[0].length;
      continue;
    }
    const code = line.codePointAt(index) ?? 0;
    const char = String.fromCodePoint(code);
    const w = charWidth(code);
    if (used + w > columns) break;
    out += char;
    used += w;
    index += char.length;
  }
  return out + '\x1b[0m';
}

/** Removes control characters, so text from outside cannot move the cursor or change colours. */
export function clean(text: string): string {
  return text.replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
}

export function formatTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/** Reads "90", "1:30" or "1:02:03" as seconds; null when it is none of those. */
export function parseTime(value: string): number | null {
  if (!/^\d+(:\d{1,2}){0,2}$/.test(value)) return null;
  return value.split(':').reduce((total, part) => total * 60 + Number(part), 0);
}

export interface Paint {
  bold(text: string): string;
  dim(text: string): string;
  green(text: string): string;
  blue(text: string): string;
  yellow(text: string): string;
  red(text: string): string;
  inverse(text: string): string;
}

/** Colour helpers; with `enabled` false they return the text unchanged. */
export function paint(enabled: boolean): Paint {
  const wrap = (open: number, close: number) => (text: string) => (enabled ? `\x1b[${open}m${text}\x1b[${close}m` : text);
  return {
    bold: wrap(1, 22),
    dim: wrap(2, 22),
    green: wrap(32, 39),
    blue: wrap(34, 39),
    yellow: wrap(33, 39),
    red: wrap(31, 39),
    inverse: wrap(7, 27),
  };
}
