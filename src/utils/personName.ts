/**
 * Customer names. A new account must give a first name and a last name, so the
 * shop can address the customer and issue an invoice in their real name.
 */

const NAME_PART_MAX = 40;
const FULL_NAME_MAX = 80;
const ALLOWED = /^[\p{L}\p{M}\u200c\u200d' -]+$/u;

/** Trims, turns runs of spaces into one, and drops a trailing half-space. */
export function tidyNamePart(value: unknown): string {
  return String(value ?? '')
    .replace(/[\s\u00a0]+/g, ' ')
    .replace(/^[\s\u200c]+|[\s\u200c]+$/g, '');
}

function letterCount(value: string): number {
  return (value.match(/\p{L}/gu) || []).length;
}

/** Why a first or last name cannot be used, or null when it is fine. */
export function namePartError(value: unknown, label: 'نام' | 'نام خانوادگی'): string | null {
  const part = tidyNamePart(value);
  if (!part) return `${label} را بنویسید.`;
  if (part.length > NAME_PART_MAX) return `${label} حداکثر ${NAME_PART_MAX} حرف می‌تواند باشد.`;
  if (!ALLOWED.test(part)) return `${label} فقط باید حروف داشته باشد (بدون عدد و علامت).`;
  if (letterCount(part) < 2) return `${label} دست‌کم دو حرف است.`;
  return null;
}

/** First and last name joined with one space, as stored in displayName. */
export function joinFullName(firstName: unknown, lastName: unknown): string {
  return `${tidyNamePart(firstName)} ${tidyNamePart(lastName)}`.trim();
}

/**
 * Why a full name (first and last together, as stored) cannot be used, or null.
 * It needs at least two words, each with two letters or more.
 */
export function fullNameError(value: unknown): string | null {
  const name = tidyNamePart(value);
  if (!name) return 'نام و نام خانوادگی را بنویسید.';
  if (name.length > FULL_NAME_MAX) return `نام و نام خانوادگی حداکثر ${FULL_NAME_MAX} حرف می‌تواند باشد.`;
  if (!ALLOWED.test(name)) return 'نام و نام خانوادگی فقط باید حروف داشته باشد (بدون عدد و علامت).';
  const words = name.split(' ').filter(word => letterCount(word) > 0);
  if (words.length < 2 || words.some(word => letterCount(word) < 2)) {
    return 'نام و نام خانوادگی را کامل بنویسید؛ هر دو لازم است.';
  }
  return null;
}
