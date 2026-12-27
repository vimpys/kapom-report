const FALLBACK_NAME = 'report';
/** file systems allow 255 bytes and a Thai character takes 3, so this leaves plenty of room */
const MAX_NAME_LENGTH = 60;
/** names Windows keeps for devices, whatever the extension */
const RESERVED_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)$/i;

/** the filename `save()` uses when it isn't given one — the report's title, minus what a file name can't hold */
export function defaultFilename(title: string | undefined): string {
  const cleaned = (title ?? '')
    .replace(/[<>:"/\\|?*\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const name = [...cleaned].slice(0, MAX_NAME_LENGTH).join('').replace(/^[. ]+|[. ]+$/g, '');

  return `${name === '' || RESERVED_NAME.test(name) ? FALLBACK_NAME : name}.pdf`;
}
