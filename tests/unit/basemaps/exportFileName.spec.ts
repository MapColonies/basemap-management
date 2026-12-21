import { describe, it, expect } from 'vitest';
import { basemapExportFileName } from '@src/basemaps/packaging/exportFileName';

describe('basemapExportFileName', () => {
  it('should name the package after the basemap', () => {
    expect(basemapExportFileName('World Imagery', 'basemap-01')).toBe('World Imagery.zip');
  });

  it('should keep a non-ASCII name as it is - the name is what makes the file meaningful', () => {
    expect(basemapExportFileName('מפת בסיס', 'basemap-01')).toBe('מפת בסיס.zip');
  });

  it.each([
    ['path separators', 'maps/world\\europe', 'maps world europe.zip'],
    ['filesystem-reserved characters', 'a<b>c:d"e|f?g*h', 'a b c d e f g h.zip'],
    ['control characters, which would also break the HTTP header', 'world\r\nX-Injected: 1', 'world X-Injected 1.zip'],
    ['runs of whitespace', 'world     imagery', 'world imagery.zip'],
    ['surrounding whitespace', '   world imagery   ', 'world imagery.zip'],
    ['a leading dot, which would hide the file', '...hidden', 'hidden.zip'],
    ['trailing dots and spaces, which Windows strips', 'world. . ', 'world.zip'],
  ])('should strip %s', (_label, name, expected) => {
    expect(basemapExportFileName(name, 'basemap-01')).toBe(expected);
  });

  it('should cap a very long name so the file name stays usable', () => {
    const fileName = basemapExportFileName('a'.repeat(500), 'basemap-01');

    expect(fileName).toBe(`${'a'.repeat(80)}.zip`);
  });

  it('should fall back to the basemap id when the name sanitizes away to nothing', () => {
    expect(basemapExportFileName('///', 'basemap-01')).toBe('basemap-01.zip');
  });

  it('should fall back to a generic name when neither the name nor the id survives sanitization', () => {
    expect(basemapExportFileName('///', '???')).toBe('basemap.zip');
  });
});
