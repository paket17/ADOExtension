import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BUILD_POLICY_TYPE_ID,
  extractFailedBuilds,
  failedBuildsSignature,
  formatFailedBuildsLabel,
  formatFailedBuildsTooltip,
  hasBlockingFailedBuild,
} from '../src/features/pr-build-status/build-status';
import { fetchPrBuildEvaluations } from '../src/tfs/api';
import type { PolicyEvaluationDto } from '../src/tfs/types';

function makeBuildEval(overrides: Partial<PolicyEvaluationDto> = {}): PolicyEvaluationDto {
  return {
    status: 'rejected',
    configuration: {
      isEnabled: true,
      isDeleted: false,
      isBlocking: true,
      type: {
        id: BUILD_POLICY_TYPE_ID,
        displayName: 'Build',
      },
      settings: {
        displayName: 'PR Quality (Linux, yml)',
        buildDefinitionId: 838,
      },
    },
    context: {
      buildId: 780087,
      buildDefinitionName: 'PR Quality (Linux)',
    },
    ...overrides,
  };
}

describe('extractFailedBuilds', () => {
  it('filters only enabled, non-deleted Build policies with rejected or broken status', () => {
    const evaluations: PolicyEvaluationDto[] = [
      makeBuildEval(),
      makeBuildEval({
        status: 'broken',
        configuration: {
          isEnabled: true,
          isDeleted: false,
          isBlocking: false,
          type: { id: BUILD_POLICY_TYPE_ID },
          settings: { displayName: 'AI QA checklist', buildDefinitionId: 1072 },
        },
        context: { buildId: 0 },
      }),
      makeBuildEval({ status: 'approved' }),
      makeBuildEval({ status: 'running' }),
      makeBuildEval({ status: 'queued' }),
      makeBuildEval({
        status: 'rejected',
        configuration: {
          isEnabled: false,
          isDeleted: false,
          isBlocking: true,
          type: { id: BUILD_POLICY_TYPE_ID },
        },
      }),
      makeBuildEval({
        status: 'rejected',
        configuration: {
          isEnabled: true,
          isDeleted: true,
          isBlocking: true,
          type: { id: BUILD_POLICY_TYPE_ID },
        },
      }),
      makeBuildEval({
        status: 'rejected',
        configuration: {
          isEnabled: true,
          isDeleted: false,
          isBlocking: true,
          type: { id: 'other-policy-type', displayName: 'Comment requirements' },
        },
      }),
    ];

    const result = extractFailedBuilds(evaluations);
    expect(result).toEqual([
      {
        name: 'PR Quality (Linux)',
        isBlocking: true,
        status: 'rejected',
        buildId: 780087,
      },
      {
        name: 'AI QA checklist',
        isBlocking: false,
        status: 'broken',
        buildId: null,
      },
    ]);
  });

  it('sorts required failed builds before optional ones and extracts error preview', () => {
    const result = extractFailedBuilds([
      makeBuildEval({
        configuration: {
          isEnabled: true,
          isDeleted: false,
          isBlocking: false,
          type: { id: BUILD_POLICY_TYPE_ID },
          settings: { displayName: 'Optional CI' },
        },
        context: { buildId: 101 },
      }),
      makeBuildEval({
        context: {
          buildId: 202,
          buildDefinitionName: 'Required CI',
          buildOutputPreview: {
            jobName: 'Debug build',
            taskName: 'Build all in Debug',
            errors: [{ lineNumber: 391, message: "Bash exited with code '255'." }],
          },
        },
      }),
    ]);

    expect(result.map((b) => b.name)).toEqual(['Required CI', 'Optional CI']);
    expect(result[0]?.errorSummary).toBe(
      "Debug build → Build all in Debug — Bash exited with code '255'.",
    );
  });
});

describe('formatting helpers', () => {
  it('formats labels, tooltip, blocking check, and signature', () => {
    const single = extractFailedBuilds([makeBuildEval()]);
    expect(formatFailedBuildsLabel(single)).toBe('1');
    expect(hasBlockingFailedBuild(single)).toBe(true);
    expect(formatFailedBuildsTooltip(single)).toBe('Build failed\nPR Quality (Linux) (обяз.)');
    expect(failedBuildsSignature(single)).toBe('780087:1:rejected:PR Quality (Linux)');

    const optionalOnly = extractFailedBuilds([
      makeBuildEval({
        configuration: {
          isEnabled: true,
          isDeleted: false,
          isBlocking: false,
          type: { id: BUILD_POLICY_TYPE_ID },
          settings: { displayName: 'Opt 1' },
        },
        context: { buildId: 1 },
      }),
      makeBuildEval({
        configuration: {
          isEnabled: true,
          isDeleted: false,
          isBlocking: false,
          type: { id: BUILD_POLICY_TYPE_ID },
          settings: { displayName: 'Opt 2' },
        },
        context: { buildId: 2 },
      }),
    ]);
    expect(formatFailedBuildsLabel(optionalOnly)).toBe('2');
    expect(hasBlockingFailedBuild(optionalOnly)).toBe(false);
    expect(formatFailedBuildsTooltip(optionalOnly)).toBe(
      'Build failed\nOpt 1 (необяз.)\nOpt 2 (необяз.)',
    );
  });
});

describe('fetchPrBuildEvaluations', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requests policy/evaluations for the PR CodeReviewId artifact', async () => {
    const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ value: [makeBuildEval()] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const data = await fetchPrBuildEvaluations(
      'IS-Builder8',
      'Kotlin',
      'b9da89da-be0f-4aa0-987f-fe4b8f25299b',
      77033,
    );

    expect(mockFetch).toHaveBeenCalledWith(
      '/IS-Builder8/Kotlin/_apis/policy/evaluations?artifactId=vstfs%3A%2F%2F%2FCodeReview%2FCodeReviewId%2Fb9da89da-be0f-4aa0-987f-fe4b8f25299b%2F77033&api-version=6.0-preview.1',
    );
    expect(data).toHaveLength(1);
  });
});
