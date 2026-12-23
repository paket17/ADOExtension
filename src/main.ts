import { startObserver } from './core/observer';
import { injectFeatureStyles } from './core/styles';
import { boardAvatarsFeature } from './features/board-avatars';
import { extMenuFeature } from './features/ext-menu';
import { prBuildStatusFeature } from './features/pr-build-status';
import { prOptionalReviewerFeature } from './features/pr-optional-reviewer';
import { prTargetBranchCopyFeature } from './features/pr-target-branch-copy';
import { prTestDecompositionFeature } from './features/pr-test-decomposition';
import { testCaseStepsFeature } from './features/test-case-steps';
import { isAzureDevOpsPage } from './tfs/context';

const features = [
  boardAvatarsFeature,
  extMenuFeature,
  prBuildStatusFeature,
  prOptionalReviewerFeature,
  prTargetBranchCopyFeature,
  prTestDecompositionFeature,
  testCaseStepsFeature,
];

if (isAzureDevOpsPage()) {
  injectFeatureStyles(features);
  startObserver(features);
}
