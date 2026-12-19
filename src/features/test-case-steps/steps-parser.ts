import type { TestCaseStep } from '../../tfs/types';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  laquo: '«',
  raquo: '»',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  bull: '•',
  middot: '·',
  deg: '°',
  plusmn: '±',
  times: '×',
  divide: '÷',
  copy: '©',
  reg: '®',
  trade: '™',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (full, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const code = Number.parseInt(lower.slice(2), 16);
      return Number.isNaN(code) || code > 0x10ffff ? full : String.fromCodePoint(code);
    }
    if (lower.startsWith('#')) {
      const code = Number.parseInt(lower.slice(1), 10);
      return Number.isNaN(code) || code > 0x10ffff ? full : String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[lower] ?? full;
  });
}

function htmlToPlainText(rawXmlText: string): string {
  // TFS хранит HTML внутри XML двойным слоем экранирования, поэтому декодируем сущности до и после снятия тегов
  const withoutTags = decodeEntities(rawXmlText)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|tr)>/gi, ' ')
    .replace(/<[^>]+>/g, '');

  return decodeEntities(withoutTags)
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseTestCaseStepsXml(xml: string): TestCaseStep[] {
  if (!xml) return [];

  const steps: TestCaseStep[] = [];
  const blockRegex = /<compref\b([^>]*?)\s*\/>|<(step|compref)\b([^>]*)>([\s\S]*?)<\/\2>/gi;

  for (const match of xml.matchAll(blockRegex)) {
    const tag = match[1] !== undefined ? 'compref' : match[2]?.toLowerCase();
    const attrs = match[1] ?? match[3] ?? '';
    const body = match[4] ?? '';

    if (tag === 'compref') {
      const refMatch = attrs.match(/\bref=["'](\d+)["']/i);
      const refId = refMatch?.[1];
      if (refId) {
        steps.push({
          index: steps.length + 1,
          action: `Shared step #${refId}`,
          expected: '',
        });
      }
      continue;
    }

    const paramStrings = Array.from(
      body.matchAll(/<parameterizedString\b[^>]*>([\s\S]*?)<\/parameterizedString>/gi),
      (m) => htmlToPlainText(m[1] ?? ''),
    );

    const action = paramStrings[0] ?? '';
    const expected = paramStrings[1] ?? '';
    if (!action && !expected) continue;

    steps.push({
      index: steps.length + 1,
      action,
      expected,
    });
  }

  return steps;
}
