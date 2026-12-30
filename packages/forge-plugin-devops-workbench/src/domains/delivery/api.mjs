/**
 * 交付（CICD）域上游 DOP-CDS API 适配器。
 * 统一复用 `shared/dop-client`（DOP 裸 Authorization 头 + 403 刷新重试）。
 */
import { ERROR_CODES, WorkbenchError } from '../../shared/errors.mjs';

export const DEFAULT_CDS_GROUP_ID = '10101';

/**
 * 创建交付域上游 CDS API 客户端。
 *
 * @param {(() => object) | { getDopClient: () => object }} getDopOrPorts
 */
export function createDeliveryApi(getDopOrPorts) {
  const getDopClient = typeof getDopOrPorts === 'function' ? getDopOrPorts : getDopOrPorts?.getDopClient;

  const dop = () => {
    const client = typeof getDopClient === 'function' ? getDopClient() : getDopClient;
    if (!client || typeof client.requestDop !== 'function') {
      throw new WorkbenchError(ERROR_CODES.CONFIG_MISSING, undefined, { upstream: 'dop-api' });
    }
    return client;
  };

  return Object.freeze({
    listParentEnvs({ signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/cicd/parentEnv/list',
        routeKey: 'delivery.cd.envs',
        signal,
        requestId,
      });
    },

    getStateOptions({ groupId = DEFAULT_CDS_GROUP_ID, signal, requestId } = {}) {
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/deploy/state/options',
        query: { groupId: String(groupId || DEFAULT_CDS_GROUP_ID) },
        routeKey: 'delivery.cd.stateOptions',
        signal,
        requestId,
      });
    },

    listSubSystemsBySystem({ systemId, signal, requestId } = {}) {
      const cleanId = String(systemId ?? '').trim();
      if (!cleanId) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少系统标识 systemId', { requestId });
      }
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/system/subSystem/code/all',
        query: { systemId: cleanId },
        routeKey: 'delivery.cd.subsystems',
        signal,
        requestId,
      });
    },

    queryEnvGroupRequest({
      groupId = DEFAULT_CDS_GROUP_ID,
      pageNum = 1,
      pageSize = 15,
      approvalStateId = '',
      pipelineStateId = '',
      systemId = '',
      subSystemId = '',
      envGroupName = '',
      subsystemType = '',
      onlineDate = '',
      signal,
      requestId,
    } = {}) {
      const query = {
        groupId: String(groupId || DEFAULT_CDS_GROUP_ID),
        pageNum,
        pageSize,
      };
      if (approvalStateId) query.approvalStateId = String(approvalStateId);
      if (pipelineStateId) query.pipelineStateId = String(pipelineStateId);
      if (systemId) query.systemId = String(systemId);
      if (subSystemId) query.subSystemId = String(subSystemId);
      if (envGroupName) query.envGroupName = String(envGroupName);
      if (subsystemType) query.subsystemType = String(subsystemType);
      if (onlineDate) query.onlineDate = String(onlineDate);
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/deployEnvGroup/queryEnvGroupRequest',
        query,
        routeKey: 'delivery.cd.groups',
        signal,
        requestId,
      });
    },

    queryGroupRequests({ groupId, signal, requestId } = {}) {
      const cleanId = String(groupId ?? '').trim();
      if (!cleanId) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少部署任务标识 groupId', { requestId });
      }
      return dop().requestDop({
        method: 'GET',
        path: `/cds/api/deployEnvGroup/queryRequest/${encodeURIComponent(cleanId)}/id`,
        routeKey: 'delivery.cd.requests',
        signal,
        requestId,
      });
    },

    queryDeployLog({ deployId, signal, requestId } = {}) {
      const cleanId = String(deployId ?? '').trim();
      if (!cleanId) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少子部署任务标识 deployId', { requestId });
      }
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/deploy/queryLog',
        query: { deployId: cleanId },
        routeKey: 'delivery.cd.deployLog',
        signal,
        requestId,
      });
    },

    getPipelineRunNodes({ lineId, runId, signal, requestId } = {}) {
      const cleanLine = String(lineId ?? '').trim();
      const cleanRun = String(runId ?? '').trim();
      if (!cleanLine || !cleanRun) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少流水线标识 lineId 或构建号 runId', { requestId });
      }
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/pipeline/job/runs/nodes2',
        query: { lineId: cleanLine, runId: cleanRun },
        routeKey: 'delivery.cd.nodes',
        signal,
        requestId,
      });
    },

    getPipelineParams({ lineId, num, signal, requestId } = {}) {
      const cleanLine = String(lineId ?? '').trim();
      const cleanNum = String(num ?? '').trim();
      if (!cleanLine || !cleanNum) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少流水线标识 lineId 或构建号 num', { requestId });
      }
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/pipeline/info/getParams',
        query: { num: cleanNum, lineId: cleanLine },
        routeKey: 'delivery.cd.params',
        signal,
        requestId,
      });
    },

    getJobJenkinsLogHtml({ lineId, num, signal, requestId } = {}) {
      const cleanLine = String(lineId ?? '').trim();
      const cleanNum = String(num ?? '').trim();
      if (!cleanLine || !cleanNum) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少流水线标识 lineId 或构建号 num', { requestId });
      }
      return dop().requestDop({
        method: 'GET',
        path: '/cds/api/pipeline/getJobJenkinsLogHtml2',
        query: { lineId: cleanLine, num: cleanNum },
        routeKey: 'delivery.cd.jobLog',
        signal,
        requestId,
      });
    },
  });
}
