export interface TfsIdentity {
  id?: string;
  displayName?: string;
  uniqueName?: string;
  descriptor?: string;
  imageUrl?: string;
  _links?: {
    avatar?: {
      href?: string;
    };
  };
}

export interface WorkItemModel {
  id(): number;
  type?: string | (() => string);
  fieldValue(refName: string): unknown;
  _raiseItemChanged?: (...args: unknown[]) => unknown;
}

export interface KnockoutDataContext {
  item?: WorkItemModel;
}

export interface KnockoutLike {
  dataFor(element: Element): KnockoutDataContext | undefined;
}

export interface TfsCardEnhancement {
  _item?: {
    children?: () => WorkItemModel[];
  };
}

export type JQueryLike = ((element: Element) => {
  data(key: string): TfsCardEnhancement[] | undefined;
});

export interface RichContentTooltipInstance {
  _$dropElement?: ArrayLike<HTMLElement>;
  _options: {
    text?: string;
  };
  _setContent(content: HTMLElement | string): void;
  _initializeContent(...args: unknown[]): unknown;
}

export interface RichContentTooltipClass {
  prototype: RichContentTooltipInstance;
}

export interface PopupContentModule {
  RichContentTooltip?: RichContentTooltipClass;
}

export interface PrUrlParams {
  collection: string;
  project: string;
  repository: string;
  pullRequestId: string;
}

export interface PrListUrlParams {
  collection: string;
  project: string;
  repository: string;
}

export interface PrReviewer extends TfsIdentity {
  vote?: number;
  isRequired?: boolean;
}

export interface GitPullRequestLabel {
  id?: string;
  name?: string;
  active?: boolean;
}

export interface GitPullRequest {
  pullRequestId: number;
  codeReviewId?: number;
  supportsIterations?: boolean;
  title: string;
  status?: string;
  isDraft?: boolean;
  creationDate?: string;
  sourceRefName?: string;
  targetRefName?: string;
  repository?: {
    id?: string;
    name?: string;
    project?: {
      id?: string;
      name?: string;
    };
  };
  createdBy?: TfsIdentity;
  reviewers?: PrReviewer[];
  labels?: GitPullRequestLabel[];
}

export interface PrArtifactStats {
  lastUpdatedDate?: string;
  commentsCount: number;
  threadsExist: boolean;
  newThreadsCount: Record<string, number> | null;
}

export type PullRequestStatus = 'active' | 'completed';

export interface PrArtifactRef {
  projectId: string;
  repositoryId: string;
  pullRequestId: number;
}

export interface WorkItemMeta {
  id: number;
  type: string;
  parentId: number | null;
  childIds?: number[];
  prRefs?: PrArtifactRef[];
  testCaseIds?: number[];
}

export interface TestPlanSummary {
  id: number;
  name: string;
  state: string;
}

export interface TestSuiteInfo {
  id: number;
  name: string;
  planId: number;
  planName: string;
  projectName: string;
  suiteType: string;
  requirementId: number | null;
}

export interface PrThreadsSummary {
  commentCount: number;
  lastUpdatedDate?: string;
}

export interface GitRepositoryInfo {
  id: string;
  name: string;
  project?: {
    id?: string;
    name?: string;
  };
}

export interface PolicyEvaluationDto {
  status?: string;
  configuration?: {
    isEnabled?: boolean;
    isDeleted?: boolean;
    isBlocking?: boolean;
    type?: {
      id?: string;
      displayName?: string;
    };
    settings?: {
      displayName?: string;
      buildDefinitionId?: number;
    };
  };
  context?: {
    buildId?: number;
    buildDefinitionId?: number;
    buildDefinitionName?: string;
    isExpired?: boolean;
    buildOutputPreview?: {
      jobName?: string;
      taskName?: string;
      errors?: Array<{
        lineNumber?: number;
        message?: string;
      }>;
    };
  };
}

export interface TestCaseStep {
  index: number;
  action: string;
  expected: string;
}

export interface TfsDataProviders {
  data?: {
    'ms.vss-web.page-data'?: {
      user?: {
        id?: string;
      };
    };
  };
}

declare global {
  interface Window {
    require?: <T = unknown>(moduleName: string) => T;
    jQuery?: JQueryLike;
    $?: JQueryLike;
    dataProviders?: TfsDataProviders;
  }
}
