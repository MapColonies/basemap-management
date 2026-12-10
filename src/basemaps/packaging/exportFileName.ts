const ZIP_EXTENSION = '.zip';
const MAX_STEM_LENGTH = 80;
const GENERIC_STEM = 'basemap';
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARACTERS = /[\u0000-\u001f\u007f<>:"/\\|?*]/g;
const WHITESPACE_RUNS = /\s+/g;
const LEADING_DOTS = /^\.+/;
const TRAILING_DOTS_AND_SPACES = /[. ]+$/;

function toFileNameStem(value: string): string {
  return value
    .replace(UNSAFE_CHARACTERS, ' ')
    .replace(WHITESPACE_RUNS, ' ')
    .trim()
    .slice(0, MAX_STEM_LENGTH)
    .replace(LEADING_DOTS, '')
    .replace(TRAILING_DOTS_AND_SPACES, '');
}

export function basemapExportFileName(name: string, basemapId: string): string {
  const stem = toFileNameStem(name) || toFileNameStem(basemapId) || GENERIC_STEM;
  return `${stem}${ZIP_EXTENSION}`;
}
