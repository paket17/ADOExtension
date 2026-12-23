import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseTestCaseStepsXml } from '../src/features/test-case-steps/steps-parser';
import { fetchWorkItemStepsXml } from '../src/tfs/api';

describe('test-case-steps/steps-parser', () => {
  it('parses ActionStep XML with encoded HTML and entities', () => {
    const xml = `
      <steps id="0" last="3">
        <step id="2" type="ActionStep">
          <parameterizedString isformatted="true">&lt;P&gt;Кликнуть на &amp;laquo;Блок&amp;raquo;&lt;/P&gt;</parameterizedString>
          <parameterizedString isformatted="true">&lt;P&gt;Открывается панель&lt;br/&gt;свойств&lt;/P&gt;</parameterizedString>
          <description/>
        </step>
        <step id="3" type="ValidateStep">
          <parameterizedString isformatted="true">&lt;DIV&gt;Проверить вкладку&lt;/DIV&gt;</parameterizedString>
          <parameterizedString isformatted="true"></parameterizedString>
          <description/>
        </step>
      </steps>
    `;

    expect(parseTestCaseStepsXml(xml)).toEqual([
      {
        index: 1,
        action: 'Кликнуть на «Блок»',
        expected: 'Открывается панель свойств',
      },
      {
        index: 2,
        action: 'Проверить вкладку',
        expected: '',
      },
    ]);
  });

  it('parses shared step compref blocks (paired and self-closing)', () => {
    const xml = `<steps id="0" last="3"><compref id="2" ref="12345"></compref><compref id="3" ref="67890" /></steps>`;
    expect(parseTestCaseStepsXml(xml)).toEqual([
      {
        index: 1,
        action: 'Shared step #12345',
        expected: '',
      },
      {
        index: 2,
        action: 'Shared step #67890',
        expected: '',
      },
    ]);
  });

  it('returns empty array for empty input', () => {
    expect(parseTestCaseStepsXml('')).toEqual([]);
  });
});

describe('tfs/api fetchWorkItemStepsXml', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('fetches Microsoft.VSTS.TCM.Steps for given test case ids', async () => {
    vi.stubGlobal('window', { location: { pathname: '/DefaultCollection/Project/_testPlans/define' } });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [
          { id: 577416, fields: { 'Microsoft.VSTS.TCM.Steps': '<steps id="0"/>' } },
          null,
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchWorkItemStepsXml([577416, 577417]);

    expect(fetchMock).toHaveBeenCalledWith(
      '/DefaultCollection/_apis/wit/workitemsbatch?api-version=6.0',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ids: [577416, 577417],
          fields: ['Microsoft.VSTS.TCM.Steps'],
          errorPolicy: 'omit',
        }),
      },
    );
    expect(result.get(577416)).toBe('<steps id="0"/>');
    expect(result.has(577417)).toBe(false);
    vi.unstubAllGlobals();
  });
});
