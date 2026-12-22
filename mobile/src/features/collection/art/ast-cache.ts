/**
 * Parse each distinct drawing once. `SvgXml` parses its own copy per instance, and the Collection
 * screen draws about 40 sprites from at most 24 drawings of 4 to 10 KB each. A string that will not
 * parse is remembered as null, so it falls back to the glyph without being tried again.
 */
export function createAstCache<Ast>(parse: (xml: string) => Ast | null) {
  const parsed = new Map<string, Ast | null>();
  let parses = 0;
  return {
    get(xml: string | undefined): Ast | null {
      if (!xml) return null;
      const hit = parsed.get(xml);
      if (hit !== undefined) return hit;
      parses += 1;
      let ast: Ast | null = null;
      try {
        ast = parse(xml);
      } catch {
        ast = null;
      }
      parsed.set(xml, ast);
      return ast;
    },
    parses: () => parses,
  };
}
