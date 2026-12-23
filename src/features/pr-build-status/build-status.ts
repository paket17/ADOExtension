import { fetchWithFallback } from '../../core/query-client';
import { fetchPrBuildEvaluations } from '../../tfs/api';
import type { PolicyEvaluationDto } from '../../tfs/types';

// Неизменяемый GUID типа политики "Build" в TFS/Azure DevOps (не зависит от локали)
export const BUILD_POLICY_TYPE_ID = '0609b952-1397-4640-95ec-e00a01b2c241';
export const BUILD_STATUS_STALE_TIME_MS = 60_000;

export interface FailedPrBuild {
  name: string;
  isBlocking: boolean;
  status: 'rejected' | 'broken';
  buildId: number | null;
  errorSummary?: string;
}

function formatErrorPreview(evaluation: PolicyEvaluationDto): string | undefined {
  const preview = evaluation.context?.buildOutputPreview;
  if (!preview) return undefined;

  const firstError = preview.errors?.find((err) => err.message?.trim())?.message?.trim();
  const location = [preview.jobName?.trim(), preview.taskName?.trim()].filter(Boolean).join(' → ');

  if (location && firstError) return `${location} — ${firstError}`;
  return firstError || location || undefined;
}

export function extractFailedBuilds(evaluations: readonly PolicyEvaluationDto[]): FailedPrBuild[] {
  const failed: FailedPrBuild[] = [];

  for (const evaluation of evaluations) {
    const config = evaluation.configuration;
    if (!config || config.isEnabled === false || config.isDeleted === true) continue;
    if (config.type?.id?.toLowerCase() !== BUILD_POLICY_TYPE_ID) continue;

    if (evaluation.status !== 'rejected' && evaluation.status !== 'broken') continue;

    const rawBuildId = evaluation.context?.buildId;
    const buildId =
      typeof rawBuildId === 'number' && Number.isInteger(rawBuildId) && rawBuildId > 0
        ? rawBuildId
        : null;
    const name =
      evaluation.context?.buildDefinitionName?.trim() ||
      config.settings?.displayName?.trim() ||
      (config.settings?.buildDefinitionId ? `Build #${config.settings.buildDefinitionId}` : 'Build');
    const errorSummary = formatErrorPreview(evaluation);

    failed.push({
      name,
      isBlocking: config.isBlocking === true,
      status: evaluation.status,
      buildId,
      ...(errorSummary ? { errorSummary } : {}),
    });
  }

  // Сначала обязательные (красные), затем необязательные (оранжевые)
  return failed.sort((a, b) => Number(b.isBlocking) - Number(a.isBlocking));
}

export function formatFailedBuildsLabel(failed: readonly FailedPrBuild[]): string {
  return String(failed.length);
}

export function hasBlockingFailedBuild(failed: readonly FailedPrBuild[]): boolean {
  return failed.some((item) => item.isBlocking);
}

export function formatFailedBuildsTooltip(failed: readonly FailedPrBuild[]): string {
  const lines = failed.map((item) => {
    const kind = item.isBlocking ? 'обяз.' : 'необяз.';
    const header = `${item.name} (${kind})`;
    return item.errorSummary ? `${header}: ${item.errorSummary}` : header;
  });
  return ['Build failed', ...lines].join('\n');
}

export function failedBuildsSignature(failed: readonly FailedPrBuild[]): string {
  return failed
    .map((item) => `${item.buildId ?? ''}:${item.isBlocking ? 1 : 0}:${item.status}:${item.name}`)
    .join('|');
}

export function prFailedBuildsQueryKey(
  collection: string,
  project: string,
  pullRequestId: number,
): readonly [string, string, string, number] {
  return ['pr-failed-builds', collection.toLowerCase(), project.toLowerCase(), pullRequestId];
}

export function getPrFailedBuildsCached(
  collection: string,
  project: string,
  projectId: string,
  pullRequestId: number,
): Promise<FailedPrBuild[]> {
  return fetchWithFallback(
    prFailedBuildsQueryKey(collection, project, pullRequestId),
    async () => {
      const evaluations = await fetchPrBuildEvaluations(collection, project, projectId, pullRequestId);
      return extractFailedBuilds(evaluations);
    },
    BUILD_STATUS_STALE_TIME_MS,
    [],
  );
}
