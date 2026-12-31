import { buildRequirementTools } from './domains/requirement/tools.mjs';
import { buildCicdTools } from './domains/cicd/tools.mjs';
import { buildOverviewTools } from './domains/overview/tools.mjs';

/**
 * Pure side-effect-free resident context declaration for @heluo/forge-plugin-devops-workbench.
 * Consumes the exact same domain tool builders registered by `apply(ctx)`.
 */
export function describeResidentContext() {
  const reqTools = buildRequirementTools(null).map((def) => ({
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    loadingTier: 'resident',
    registrationMode: 'static',
    sourceFile: 'packages/forge-plugin-devops-workbench/src/domains/requirement/tools.mjs',
  }));
  const overviewTools = buildOverviewTools(null).map((def) => ({
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    loadingTier: 'resident',
    registrationMode: 'static',
    sourceFile: 'packages/forge-plugin-devops-workbench/src/domains/overview/tools.mjs',
  }));
  const cicdTools = buildCicdTools(null).map((def) => ({
    name: def.name,
    description: def.description,
    parameters: def.parameters,
    loadingTier: 'resident',
    registrationMode: 'static',
    sourceFile: 'packages/forge-plugin-devops-workbench/src/domains/cicd/tools.mjs',
  }));
  return {
    schemaVersion: 1,
    package: '@heluo/forge-plugin-devops-workbench',
    tools: [...reqTools, ...overviewTools, ...cicdTools],
  };
}
