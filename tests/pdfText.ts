import { inflateSync } from 'node:zlib';

// PDFKit emits a Type 0 font and ToUnicode map for each embedded face.
export function pdfPages(pdf: Buffer): Array<{ text: string; lines: Array<{ text: string; x: number; y: number }> }> {
  const objects = new Map([...pdf.toString('latin1').matchAll(/^(\d+) 0 obj\r?\n([\s\S]*?)\r?\nendobj/gm)]
    .map(([, id, object]) => [id, object]));
  const reference = (object: string, key: string) => object.match(new RegExp(`/${key} (\\d+) 0 R`))![1];
  const stream = (id: string) => {
    const object = objects.get(id)!;
    const marker = /stream\r?\n/.exec(object)!;
    const start = marker.index + marker[0].length;
    const size = Number(object.match(/\/Length (\d+)/)![1]);
    return inflateSync(Buffer.from(object.slice(start, start + size), 'latin1')).toString('ascii');
  };
  const mapping = (fontId: string) => {
    const map = new Map<number, string>();
    for (const [, first, symbols] of stream(reference(objects.get(fontId)!, 'ToUnicode'))
      .matchAll(/<([\da-f]+)>\s+<[\da-f]+>\s+\[([^\]]+)\]/gi)) {
      let code = Number.parseInt(first, 16);
      for (const [, text] of symbols.matchAll(/<([^>]+)>/g)) {
        const characters = text.replace(/\s+/g, '').match(/.{4}/g)!;
        map.set(code++, characters.map(character => String.fromCharCode(Number.parseInt(character, 16))).join(''));
      }
    }
    return map;
  };

  return [...objects.values()].filter(object => /\/Type \/Page\b/.test(object)).map(page => {
    const resources = objects.get(reference(page, 'Resources'))!;
    const fonts = new Map([...resources.matchAll(/\/(F\d+) (\d+) 0 R/g)].map(([, name, id]) => [name, mapping(id)]));
    const lines = [...stream(reference(page, 'Contents')).matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm\r?\n\/(F\d+) [\d.]+ Tf\r?\n\[([^\]]+)\] TJ/g)]
      .map(([, x, y, font, line]) => ({ x: Number(x), y: Number(y), text: [...line.matchAll(/<([0-9a-f]+)>/gi)]
        .flatMap(([, glyphs]) => glyphs.match(/.{4}/g) ?? []).map(glyph => fonts.get(font)!.get(Number.parseInt(glyph, 16)) ?? '').join('') }));
    return { lines, text: lines.map(line => line.text).join('\n') };
  });
}
