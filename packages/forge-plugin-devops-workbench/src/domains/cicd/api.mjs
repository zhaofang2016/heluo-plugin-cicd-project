/**
 * 交付（CICD）域上游 API 适配器：测试发版记录、FDOP1701 触发参数与 CI/CD 流水线构建记录。
 *
 * 说明：
 *   1. 统一复用 `requestDop`（裸 Authorization 头、403 刷新重试一次），不新增客户端基础设施；
 *   2. 仅透传结构化参数，结果包络差异（ResultDto / 裸对象）由 `service.mjs` 归一；
 *   3. 默认只读查询；仅测试发版提交走 `POST /odo/api/bizFlow/FDOP1701/start`（按 mock-server 契约，需用户点击「提交」后触发）。
 */
import { ERROR_CODES, WorkbenchError } from '../../shared/errors.mjs';

/**
 * 创建交付（CICD）域上游 API 客户端。
 *
 * @param {(() => object) | object} getDopClient
 */
export function createCicdApi(getDopClient) {
  const dop = () => {
    const client = typeof getDopClient === 'function' ? getDopClient() : getDopClient;
    if (!client || typeof client.requestDop !== 'function') {
      throw new WorkbenchError(ERROR_CODES.CONFIG_MISSING, undefined, { upstream: 'dop-api' });
    }
    return client;
  };

  return Object.freeze({
    /** 测试发版记录分页查询（condition 为 JSON 字符串，申请时间窗必填）。 */
    queryReleasePage({ condition, page = 1, size = 10, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/odo/api/deploy/getdeploy',
        query: {
          condition: JSON.stringify(condition ?? {}),
          page,
          size,
        },
        routeKey: 'cicd.release.list',
        signal,
        requestId,
      });
    },

    /** 单条测试发版记录（裸 DopDeploy，无 ResultDto 包络）。 */
    getReleaseInfo({ applyId, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/odo/api/deploy/info',
        query: { applyId },
        routeKey: 'cicd.release.info',
        signal,
        requestId,
      });
    },

    /** 记录 + 发布列表 + 子系统信息（ResultDto）。 */
    getReleaseDetail({ applyId, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/odo/api/deploy/getDeployDetail',
        query: { applyId },
        routeKey: 'cicd.release.detail',
        signal,
        requestId,
      });
    },

    /** 发布内容 ReleaseDeployContentInfo（ResultDto）。 */
    getReleaseContent({ applyId, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: `/odo/api/deploy/${encodeURIComponent(String(applyId ?? ''))}/info`,
        routeKey: 'cicd.release.content',
        signal,
        requestId,
      });
    },

    /** FDOP1701 流程归档数据（申请侧触发参数载体）。 */
    getFlowData({ workItemId = '', taskId = '', signal, requestId } = {}) {
      const query = {};
      if (workItemId !== '') query.workItemId = workItemId;
      if (taskId !== '') query.taskId = taskId;
      return dop().requestDop({
        method: 'GET',
        path: '/odo/api/bizFlow/FDOP1701/flowData',
        query,
        routeKey: 'cicd.release.flowData',
        signal,
        requestId,
      });
    },

    /** 校验测试发版记录是否已产生构建号。 */
    validateBuildNumber({ applyId, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/odo/api/jenkins/pipeline/validateNumber',
        query: { applyId },
        routeKey: 'cicd.release.validateNumber',
        signal,
        requestId,
      });
    },

    /** 发起测试发版（FDOP1701 流程启动，mock-server 契约：POST /odo/api/bizFlow/FDOP1701/start）。 */
    startFdop1701Release({ body, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'POST',
        path: '/odo/api/bizFlow/FDOP1701/start',
        body,
        routeKey: 'cicd.release.submit',
        signal,
        requestId,
      });
    },

    /** 流水线列表（含 SCC 流水线 id 与 Jenkins job 元数据）。 */
    listPipelines({
      page = 1,
      size = 100,
      systemId = '',
      subSystemId = '',
      sortColumn = '',
      sortDesc = '',
      signal,
      requestId,
    } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/pmc/api/pipeline/2/pipeLine/list',
        query: { page, size, systemId, subSystemId, sortColumn, sortDesc },
        routeKey: 'cicd.pipeline.list',
        signal,
        requestId,
      });
    },

    /** 系统字典：/scc/api/system/list 返回 [{ id, code, name }]，用于把 systemId 展示为「code-name」。 */
    listSystems({ search = '', signal, requestId } = {}) {
      const query = {};
      if (search) query.search = search;
      return dop().requestDop({
        method: 'GET',
        path: '/scc/api/system/list',
        query,
        routeKey: 'cicd.system.list',
        signal,
        requestId,
      });
    },

    /** 按分队跨流水线构建历史（真实 total，按 startTime/buildNum 倒序分页）。 */
    listTeamBuildRuns({
      teamId = '',
      page = 1,
      size = 10,
      env = '',
      systemId = '',
      subSystemId = '',
      startTimeFrom = '',
      startTimeTo = '',
      result = '',
      signal,
      requestId,
    } = {}) {
      const query = { teamId, page, size };
      if (env) query.env = env;
      if (systemId) query.systemId = systemId;
      if (subSystemId) query.subSystemId = subSystemId;
      if (startTimeFrom) query.startTimeFrom = startTimeFrom;
      if (startTimeTo) query.startTimeTo = startTimeTo;
      if (result) query.result = result;
      return dop().requestDop({
        method: 'GET',
        path: '/pmc/api/pipeline/2/team/build/runs',
        query,
        routeKey: 'cicd.pipeline.team_runs',
        signal,
        requestId,
      });
    },

    /** 流水线构建运行记录（无 total，ResultDto.total 恒 0；契约仅 lineId/start/limit）。 */
    listPipelineRuns({ lineId, start = 0, limit = 10, signal, requestId } = {}) {
      const query = { lineId, start, limit };
      return dop().requestDop({
        method: 'GET',
        path: '/pmc/api/pipeline/2/job/runs',
        query,
        routeKey: 'cicd.pipeline.runs',
        signal,
        requestId,
      });
    },

    /** 构建侧触发参数 NameValue[]。 */
    getBuildParams({ num, lineId, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/pmc/api/pipeline/info/getParams',
        query: { num, lineId },
        routeKey: 'cicd.pipeline.params',
        signal,
        requestId,
      });
    },
  });
}
