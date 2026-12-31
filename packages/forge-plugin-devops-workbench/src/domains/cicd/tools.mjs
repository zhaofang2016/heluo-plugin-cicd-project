/**
 * 交付（CICD）域只读模型工具集：
 *   - forge_workbench_test_release_query
 *   - forge_workbench_release_reverse_params
 *   - forge_workbench_ci_pipeline_records
 *   - forge_workbench_cd_pipeline_records
 */
import { json, TOOL_OUTPUT, toolFailure } from '../../shared/tool-helpers.mjs';

export const CICD_TOOL_NAMES = Object.freeze([
  'forge_workbench_test_release_query',
  'forge_workbench_release_reverse_params',
  'forge_workbench_ci_pipeline_records',
  'forge_workbench_cd_pipeline_records',
]);

const CI_ENV_ENUM = Object.freeze(['CI', 'Feature-Build', 'Database-Modification']);

/**
 * 构造交付（CICD）域只读工具定义。
 *
 * @param {{
 *   queryTestReleases: Function,
 *   reverseTestReleaseParams: Function,
 *   queryPipelineRecords: Function,
 * }} service
 */
export function buildCicdTools(service) {
  return [
    {
      name: 'forge_workbench_test_release_query',
      description: 'Read-only DOP test release query. applyStartTime/applyEndTime required, window <= 90 days.',
      parameters: {
        type: 'object',
        properties: {
          applyStartTime: { type: 'string', description: 'Start (YYYY-MM-DD).' },
          applyEndTime: { type: 'string', description: 'End (YYYY-MM-DD).' },
          deployEnv: { type: 'string' },
          deployType: { type: 'string' },
          subSystemId: { type: 'string' },
          systemId: { type: 'string' },
          applyUser: { type: 'string' },
          applyId: { type: 'string' },
          page: { type: 'integer', minimum: 1, maximum: 200 },
          size: { type: 'integer', minimum: 1, maximum: 50 },
        },
        required: ['applyStartTime', 'applyEndTime'],
        additionalProperties: false,
      },
      output: TOOL_OUTPUT,
      async execute(args) {
        try {
          const res = await service.queryTestReleases({
            applyStartTime: args?.applyStartTime,
            applyEndTime: args?.applyEndTime,
            deployEnv: args?.deployEnv ?? '',
            deployType: args?.deployType ?? '',
            subSystemId: args?.subSystemId ?? '',
            systemId: args?.systemId ?? '',
            applyUser: args?.applyUser ?? '',
            applyId: args?.applyId ?? '',
            page: Number.isInteger(args?.page) ? args.page : 1,
            size: Number.isInteger(args?.size) ? args.size : 10,
          });
          return json({
            ok: true,
            total: res.total,
            page: res.page,
            size: res.size,
            items: res.items.map((item) => ({
              applyId: item.applyId,
              subSystemCode: item.subSystemCode,
              systemName: item.systemName,
              subSystemName: item.subSystemName,
              deployEnv: item.deployEnv,
              deployType: item.deployType,
              releaseTypeId: item.releaseTypeId,
              deployVersion: item.deployVersion,
              codeSub: item.codeSub,
              deployStatus: item.deployStatus,
              applyTime: item.applyTime,
              planDate: item.planDate,
              applyUser: item.applyUser,
              userName: item.userName,
              releaseScheduleNo: item.releaseScheduleNo,
            })),
          });
        } catch (err) {
          return toolFailure('forge_workbench_test_release_query', err);
        }
      },
    },
    {
      name: 'forge_workbench_release_reverse_params',
      description: 'Read-only reverse lookup of trigger params for one test release by applyId.',
      parameters: {
        type: 'object',
        properties: {
          applyId: { type: 'string' },
        },
        required: ['applyId'],
        additionalProperties: false,
      },
      output: TOOL_OUTPUT,
      async execute(args) {
        try {
          return json(await service.reverseTestReleaseParams({ applyId: args?.applyId }));
        } catch (err) {
          return toolFailure('forge_workbench_release_reverse_params', err);
        }
      },
    },
    {
      name: 'forge_workbench_ci_pipeline_records',
      description: 'Read-only CI build history query for one team; teamId required.',
      parameters: {
        type: 'object',
        properties: {
          teamId: { type: 'string' },
          systemId: { type: 'string' },
          subSystemId: { type: 'string' },
          env: { type: 'string', enum: [...CI_ENV_ENUM] },
          page: { type: 'integer', minimum: 1, maximum: 10000 },
          size: { type: 'integer', minimum: 1, maximum: 100 },
          startTimeFrom: { type: 'string' },
          startTimeTo: { type: 'string' },
          result: { type: 'string' },
        },
        required: ['teamId'],
        additionalProperties: false,
      },
      output: TOOL_OUTPUT,
      async execute(args) {
        try {
          return json(await service.queryPipelineRecords({
            kind: 'ci',
            teamId: args?.teamId ?? '',
            systemId: args?.systemId ?? '',
            subSystemId: args?.subSystemId ?? '',
            env: args?.env ?? '',
            page: Number.isInteger(args?.page) ? args.page : 1,
            size: Number.isInteger(args?.size) ? args.size : 20,
            startTimeFrom: args?.startTimeFrom ?? '',
            startTimeTo: args?.startTimeTo ?? '',
            result: args?.result ?? '',
          }));
        } catch (err) {
          return toolFailure('forge_workbench_ci_pipeline_records', err);
        }
      },
    },
    {
      name: 'forge_workbench_cd_pipeline_records',
      description: 'Read-only CD deployment pipelines and runs query; env must be non-CI (e.g. SIT/U8/PROD).',
      parameters: {
        type: 'object',
        properties: {
          systemId: { type: 'string' },
          subSystemId: { type: 'string' },
          env: { type: 'string' },
          start: { type: 'integer', minimum: 0, maximum: 1000 },
          limit: { type: 'integer', minimum: 1, maximum: 50 },
        },
        additionalProperties: false,
      },
      output: TOOL_OUTPUT,
      async execute(args) {
        try {
          return json(await service.queryPipelineRecords({
            kind: 'cd',
            systemId: args?.systemId ?? '',
            subSystemId: args?.subSystemId ?? '',
            env: args?.env ?? '',
            start: Number.isInteger(args?.start) ? args.start : 0,
            limit: Number.isInteger(args?.limit) ? args.limit : 10,
          }));
        } catch (err) {
          return toolFailure('forge_workbench_cd_pipeline_records', err);
        }
      },
    },
  ];
}
