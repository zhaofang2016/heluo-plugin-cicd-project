/**
 * 交付（CICD）域业务编排：CD 筛选字典、部署任务分页列表、部署详情聚合（子任务/服务器状态/节点/容器参数）与控制台日志。
 *
 * 严格约束：
 *   1. 纯只读透传与白名单投影，不执行重跑、终止、发布或回滚等写操作；
 *   2. 共享字典与容器参数缓存均带代次校验（generation counter）并解耦调用方 AbortSignal；
 *   3. 严格优先取 groupServerLogs[].serverLogs[].buildNum（忽略无效 0）作为 nodes2 与 getJobJenkinsLogHtml2 的构建号。
 */
import { ERROR_CODES, WorkbenchError } from '../../shared/errors.mjs';
import { sanitizePortalUrl } from '../../shared/url-safety.mjs';
import { createDeliveryApi, DEFAULT_CDS_GROUP_ID } from './api.mjs';

export const DELIVERY_CD_STATE_FILTERS = Object.freeze({
  all: '',
  success: 'success',
  failed: 'failed',
  running: 'deploying',
});

function toArray(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  for (const key of ['items', 'list', 'records', 'rows', 'content', 'data']) {
    if (Array.isArray(raw[key])) return raw[key];
  }
  return [];
}

function validBuildNum(v) {
  if (v === undefined || v === null) return '';
  const s = String(v).trim();
  if (!s || s === '0') return '';
  return s;
}

function resolvePipelineRef(req, serverLogGroup, srv = null) {
  const ent = serverLogGroup?.deployRequestEntity ?? null;
  let srvHit = null;
  if (Array.isArray(serverLogGroup?.groupServerLogs)) {
    for (const g of serverLogGroup.groupServerLogs) {
      const list = Array.isArray(g?.serverLogs) ? g.serverLogs : [];
      for (const s of list) {
        if (validBuildNum(s?.buildNum)) {
          srvHit = s;
          break;
        }
      }
      if (srvHit) break;
    }
    if (!srvHit) {
      const firstGroup = serverLogGroup.groupServerLogs[0];
      srvHit = Array.isArray(firstGroup?.serverLogs) ? (firstGroup.serverLogs[0] ?? null) : null;
    }
  }
  const lineId = String(
    srv?.pipelineId
    ?? srvHit?.pipelineId
    ?? req?.pipelineId
    ?? req?.lineId
    ?? ent?.pipelineId
    ?? ent?.lineId
    ?? '',
  ).trim();
  const buildNum = validBuildNum(srv?.buildNum)
    || validBuildNum(srvHit?.buildNum)
    || validBuildNum(req?.pipelineBuildNumber)
    || validBuildNum(req?.buildNumber)
    || validBuildNum(ent?.pipelineBuildNumber)
    || validBuildNum(ent?.buildNumber)
    || '';
  return { lineId, buildNum };
}

function projectNamedStatus(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'object') {
    const code = String(raw.code ?? raw.id ?? raw.value ?? raw.state ?? '').trim();
    const name = String(raw.name ?? '').trim();
    if (!code && !name) return null;
    return { code: code || name, name: name || code };
  }
  const code = String(raw).trim();
  return code ? { code, name: '' } : null;
}

function projectSystem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? '').trim();
  const code = String(raw.code ?? raw.systemCode ?? '').trim();
  const name = String(raw.name ?? raw.systemName ?? '').trim();
  if (!id && !code && !name) return null;
  return { id, code, name };
}

function projectSubSystem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id ?? '').trim();
  const code = String(raw.code ?? raw.subSystemCode ?? '').trim();
  const name = String(raw.name ?? raw.subSystemName ?? '').trim();
  const systemId = String(raw.systemId ?? '').trim();
  const deployType = raw.deployType === undefined || raw.deployType === null ? '' : String(raw.deployType).trim();
  if (!id && !code && !name) return null;
  return { id, systemId, code, name, deployType };
}

function projectGroupItem(item, portalLinks) {
  const id = String(item?.id ?? '').trim();
  const groupRequestId = String(item?.groupRequestId ?? '').trim();
  const subSystem = projectSubSystem(item?.subSystem);
  const system = projectSystem(item?.system);
  const rawPackageUrl = String(item?.packageUrl ?? item?.deployFileUrl ?? item?.artifactUrl ?? '').trim();
  const packageUrl = rawPackageUrl ? sanitizePortalUrl(rawPackageUrl) : '';
  const packageFileName = rawPackageUrl ? rawPackageUrl.split('?')[0].split('/').pop() : '';
  return {
    id,
    groupRequestId,
    systemId: String(item?.systemId ?? system?.id ?? '').trim(),
    systemCode: String(item?.systemCode ?? system?.code ?? '').trim(),
    systemName: String(item?.systemName ?? system?.name ?? '').trim(),
    system,
    subSystemId: String(item?.subSystemId ?? subSystem?.id ?? '').trim(),
    subSystemCode: String(item?.subSystemCode ?? subSystem?.code ?? '').trim(),
    subSystemName: String(item?.subSystemName ?? subSystem?.name ?? '').trim(),
    subSystem,
    deployType: String(
      subSystem?.deployType
      ?? item?.deployType
      ?? item?.subsystemType
      ?? '',
    ).trim(),
    envGroupName: String(item?.envGroupName ?? item?.env ?? '').trim(),
    pipelineState: projectNamedStatus(item?.pipelineState ?? item?.pipelineStateId),
    approvalState: projectNamedStatus(item?.approvalState ?? item?.approvalStateId),
    packageUrl,
    artifactName: String(
      packageFileName
      || item?.packageName
      || item?.artifactName
      || item?.deployVersion
      || item?.version
      || '',
    ).trim(),
    onlineDate: item?.onlineDate ? String(item.onlineDate).trim() : '',
    createDate: item?.createDate ? String(item.createDate).trim() : '',
    creator: String(item?.createUserName ?? item?.creator ?? item?.userName ?? '').trim(),
    portalUrl: portalLinks?.deliveryDeployUrl?.(id) ?? '',
  };
}

function extractContainerParams(raw) {
  if (!raw) return null;
  const map = {};
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (item && item.name != null && item.value != null && String(item.value).trim() !== '') {
        map[String(item.name)] = String(item.value).trim();
      }
    }
  } else if (typeof raw === 'object') {
    const nested = raw.list ?? raw.params ?? raw.parameters;
    if (Array.isArray(nested)) return extractContainerParams(nested);
    for (const [k, val] of Object.entries(raw)) {
      if (val != null && typeof val !== 'object' && String(val).trim() !== '') {
        map[k] = String(val).trim();
      }
    }
  }
  const cluster = map.cluster || '';
  const namespace = map.namespace || '';
  const deploymentName = map.deployment_name || '';
  const configmapName = map.configmap_name || '';
  if (!cluster && !namespace && !deploymentName && !configmapName) return null;
  return {
    cluster,
    namespace,
    deployment_name: deploymentName,
    configmap_name: configmapName,
  };
}

function projectRequestItem(req) {
  return {
    id: String(req?.id ?? '').trim(),
    env: String(req?.env ?? req?.envName ?? req?.envGroupName ?? '').trim(),
    pipelineId: String(req?.pipelineId ?? req?.lineId ?? '').trim(),
    pipelineBuildNumber: validBuildNum(req?.pipelineBuildNumber ?? req?.buildNumber),
    pipelineState: projectNamedStatus(req?.pipelineState ?? req?.pipelineStateId),
    deployType: req?.deployType === undefined || req?.deployType === null ? '' : String(req.deployType).trim(),
    startTime: req?.startTime ? String(req.startTime) : '',
    endTime: req?.endTime ? String(req.endTime) : '',
    duration: req?.duration ?? req?.durationMillis ?? null,
  };
}

function projectServerLogGroup(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const rawGroups = Array.isArray(raw.groupServerLogs) ? raw.groupServerLogs : [];
  const groupServerLogs = rawGroups.map((g, gIdx) => ({
    group: String(g?.group ?? g?.groupName ?? (gIdx + 1)),
    serverLogs: (Array.isArray(g?.serverLogs) ? g.serverLogs : []).map((s, sIdx) => ({
      id: String(s?.id ?? `${gIdx}-${sIdx}`),
      serverIp: s?.serverIp ? String(s.serverIp).trim() : '',
      deployStatus: s?.deployStatus === undefined || s?.deployStatus === null ? '' : String(s.deployStatus),
      pipelineId: String(s?.pipelineId ?? s?.lineId ?? '').trim(),
      buildNum: validBuildNum(s?.buildNum),
    })),
  }));
  const ent = raw.deployRequestEntity && typeof raw.deployRequestEntity === 'object'
    ? {
      pipelineId: String(raw.deployRequestEntity.pipelineId ?? raw.deployRequestEntity.lineId ?? '').trim(),
      pipelineBuildNumber: validBuildNum(
        raw.deployRequestEntity.pipelineBuildNumber ?? raw.deployRequestEntity.buildNumber,
      ),
    }
    : null;
  return { groupServerLogs, deployRequestEntity: ent };
}

function projectPipelineNodes(raw) {
  return toArray(raw).map((n, idx) => ({
    id: String(n?.id ?? idx),
    name: String(n?.displayName ?? n?.name ?? n?.stepName ?? `步骤 ${idx + 1}`).trim(),
    result: String(n?.result ?? '').trim(),
    state: String(n?.state ?? n?.status ?? '').trim(),
    durationInMillis: Number.isFinite(Number(n?.durationInMillis ?? n?.duration))
      ? Number(n?.durationInMillis ?? n?.duration)
      : null,
  }));
}

/**
 * 创建交付（CICD）域服务实例。
 *
 * @param {{ runtime: ReturnType<import('../../shared/session-runtime.mjs').createSessionRuntime>, logger?: Function }} options
 */
export function createDeliveryDomain({ runtime, logger }) {
  const api = createDeliveryApi(() => runtime.dopClient);

  /** @type {Map<string, { systems: Array<object>, parentEnvs: Array<string> }>} */
  const optionsCache = new Map();
  /** @type {Map<string, Promise<{ systems: Array<object>, parentEnvs: Array<string> }>>} */
  const inFlightOptions = new Map();
  /** @type {Map<string, Array<object>>} */
  const subsystemsCache = new Map();
  /** @type {Map<string, object | null>} */
  const paramsCache = new Map();
  let cacheGeneration = 0;

  function clearCaches() {
    cacheGeneration += 1;
    optionsCache.clear();
    inFlightOptions.clear();
    subsystemsCache.clear();
    paramsCache.clear();
  }

  runtime.onConfigChange(clearCaches);
  runtime.onDispose(clearCaches);

  async function loadOptionsCached(sessionKey, { refresh = false } = {}) {
    if (!refresh && optionsCache.has(sessionKey)) {
      return optionsCache.get(sessionKey);
    }
    if (!refresh && inFlightOptions.has(sessionKey)) {
      return inFlightOptions.get(sessionKey);
    }

    const myGen = cacheGeneration;
    const tracked = runtime.trackController();
    const task = (async () => {
      try {
        const [rawEnvs, rawOpts] = await Promise.all([
          api.listParentEnvs({ signal: tracked.controller.signal }).catch(() => []),
          api.getStateOptions({ groupId: DEFAULT_CDS_GROUP_ID, signal: tracked.controller.signal }).catch(() => ({})),
        ]);

        const envSet = new Set();
        for (const item of toArray(rawEnvs)) {
          const val = typeof item === 'string'
            ? item.trim()
            : String(item?.envGroupName ?? item?.name ?? item?.code ?? item?.id ?? '').trim();
          if (val) envSet.add(val);
        }
        const parentEnvs = [...envSet];

        const rawSysList = Array.isArray(rawOpts?.systemList)
          ? rawOpts.systemList
          : toArray(rawOpts?.systems ?? rawOpts);
        const systems = rawSysList
          .map((s) => projectSystem(s))
          .filter((s) => s && s.id);

        const result = { systems, parentEnvs };
        if (myGen === cacheGeneration && (systems.length > 0 || parentEnvs.length > 0)) {
          optionsCache.set(sessionKey, result);
        }
        return result;
      } finally {
        tracked.release();
        if (inFlightOptions.get(sessionKey) === task) {
          inFlightOptions.delete(sessionKey);
        }
      }
    })();

    inFlightOptions.set(sessionKey, task);
    return task;
  }

  async function getDeliveryOptions({ refresh = false } = {}) {
    runtime.assertActive();
    const authState = await runtime.resolveAuthSession({ allowSignedOut: false });
    const data = await loadOptionsCached(authState.sessionKey, { refresh });
    return {
      ok: true,
      endpointKind: runtime.endpointKind,
      isLoopbackEndpoint: runtime.isLoopbackEndpoint,
      systems: data.systems,
      parentEnvs: data.parentEnvs,
    };
  }

  async function getDeliverySubSystems({ systemId } = {}) {
    runtime.assertActive();
    const cleanId = String(systemId ?? '').trim();
    if (!cleanId) {
      return {
        ok: true,
        endpointKind: runtime.endpointKind,
        isLoopbackEndpoint: runtime.isLoopbackEndpoint,
        systemId: '',
        items: [],
      };
    }
    const authState = await runtime.resolveAuthSession({ allowSignedOut: false });
    const cacheKey = `${authState.sessionKey}|${cleanId}`;
    if (subsystemsCache.has(cacheKey)) {
      return {
        ok: true,
        endpointKind: runtime.endpointKind,
        isLoopbackEndpoint: runtime.isLoopbackEndpoint,
        systemId: cleanId,
        items: subsystemsCache.get(cacheKey),
      };
    }

    const myGen = cacheGeneration;
    const tracked = runtime.trackController();
    try {
      const raw = await api.listSubSystemsBySystem({ systemId: cleanId, signal: tracked.controller.signal });
      const items = toArray(raw).map((x) => projectSubSystem(x)).filter((x) => x && x.id);
      if (myGen === cacheGeneration) {
        subsystemsCache.set(cacheKey, items);
      }
      return {
        ok: true,
        endpointKind: runtime.endpointKind,
        isLoopbackEndpoint: runtime.isLoopbackEndpoint,
        systemId: cleanId,
        items,
      };
    } finally {
      tracked.release();
    }
  }

  async function getDeliveryGroups({
    pageNum = 1,
    pageSize = 15,
    systemId = '',
    subSystemId = '',
    envGroupName = '',
    stateFilter = 'all',
  } = {}) {
    runtime.assertActive();
    const cleanState = String(stateFilter ?? 'all').trim() || 'all';
    if (!(cleanState in DELIVERY_CD_STATE_FILTERS)) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `不支持的部署状态筛选: ${cleanState}`);
    }

    await runtime.resolveAuthSession({ allowSignedOut: false });
    const tracked = runtime.trackController();
    const portalLinks = runtime.portalLinks;
    try {
      const raw = await api.queryEnvGroupRequest({
        groupId: DEFAULT_CDS_GROUP_ID,
        pageNum,
        pageSize,
        pipelineStateId: DELIVERY_CD_STATE_FILTERS[cleanState],
        systemId: String(systemId ?? '').trim(),
        subSystemId: String(subSystemId ?? '').trim(),
        envGroupName: String(envGroupName ?? '').trim(),
        signal: tracked.controller.signal,
      });

      const listArr = toArray(raw);
      const items = listArr.map((item) => projectGroupItem(item, portalLinks));
      const rawTotal = raw?.totalItems ?? raw?.total ?? raw?.totalCount ?? raw?.totalElements ?? raw?.count;
      const totalItems = (rawTotal !== undefined && rawTotal !== null && Number.isFinite(Number(rawTotal)))
        ? Number(rawTotal)
        : items.length;
      const rawPages = raw?.totalPages ?? raw?.pages;
      const totalPages = (rawPages !== undefined && rawPages !== null && Number.isFinite(Number(rawPages)) && Number(rawPages) > 0)
        ? Number(rawPages)
        : Math.max(1, Math.ceil(totalItems / Math.max(1, pageSize)));

      return {
        ok: true,
        endpointKind: runtime.endpointKind,
        isLoopbackEndpoint: runtime.isLoopbackEndpoint,
        items,
        pageNum,
        pageSize,
        totalItems,
        totalPages,
      };
    } finally {
      tracked.release();
    }
  }

  async function getDeliveryGroupDetail({ groupId, groupRequestId = '', deployType = '' } = {}) {
    runtime.assertActive();
    const cleanId = String(groupId ?? '').trim();
    if (!cleanId) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少部署任务标识 groupId');
    }

    const authState = await runtime.resolveAuthSession({ allowSignedOut: false });
    const tracked = runtime.trackController();
    const signal = tracked.controller.signal;
    const myGen = cacheGeneration;
    try {
      let rawReqs = toArray(await api.queryGroupRequests({ groupId: cleanId, signal }));
      const altId = String(groupRequestId ?? '').trim();
      if (!rawReqs.length && altId && altId !== cleanId) {
        rawReqs = toArray(await api.queryGroupRequests({ groupId: altId, signal }).catch(() => []));
      }

      const requests = rawReqs.map((r) => projectRequestItem(r));
      const serverLogGroups = {};
      const logResults = await Promise.all(
        requests.map((r) =>
          api.queryDeployLog({ deployId: r.id, signal })
            .then((data) => ({ id: r.id, data: projectServerLogGroup(data) }))
            .catch((err) => {
              logger?.('workbench.delivery.queryLog_error', { deployId: r.id, message: err?.message });
              return { id: r.id, data: null };
            }),
        ),
      );
      for (const entry of logResults) {
        if (entry.data) serverLogGroups[entry.id] = entry.data;
      }

      const nodeTargets = new Map();
      const paramTargets = new Map();
      const isContainerTask = String(deployType ?? '').trim() === '0';

      for (const req of requests) {
        const lg = serverLogGroups[req.id] ?? null;
        const ref = resolvePipelineRef(req, lg);
        if (ref.lineId && ref.buildNum) {
          const k = `${ref.lineId}|${ref.buildNum}`;
          if (!nodeTargets.has(k)) nodeTargets.set(k, { key: k, lineId: ref.lineId, runId: ref.buildNum });
        }

        const groups = Array.isArray(lg?.groupServerLogs) ? lg.groupServerLogs : [];
        const allSrvs = [];
        for (const g of groups) {
          for (const s of (g.serverLogs || [])) allSrvs.push(s);
        }
        const hasAnyIp = allSrvs.some((s) => Boolean(s.serverIp));
        if (isContainerTask || !hasAnyIp) {
          const addParamTarget = (lineId, buildNum) => {
            if (!lineId || !buildNum) return;
            const k = `${lineId}|${buildNum}`;
            const ck = `${authState.sessionKey}|${k}`;
            if (!paramsCache.has(ck) && !paramTargets.has(k)) {
              paramTargets.set(k, { key: k, cacheKey: ck, lineId, num: buildNum });
            }
          };
          addParamTarget(ref.lineId, ref.buildNum);
          for (const s of allSrvs) {
            const sref = resolvePipelineRef(req, lg, s);
            if (sref.lineId && sref.buildNum) {
              const nk = `${sref.lineId}|${sref.buildNum}`;
              if (!nodeTargets.has(nk)) nodeTargets.set(nk, { key: nk, lineId: sref.lineId, runId: sref.buildNum });
            }
            addParamTarget(sref.lineId, sref.buildNum);
          }
        }
      }

      const [nodeSettled, paramSettled] = await Promise.all([
        Promise.all(
          [...nodeTargets.values()].map((t) =>
            api.getPipelineRunNodes({ lineId: t.lineId, runId: t.runId, signal })
              .then((data) => ({ key: t.key, nodes: projectPipelineNodes(data) }))
              .catch(() => ({ key: t.key, nodes: [] })),
          ),
        ),
        Promise.all(
          [...paramTargets.values()].map((t) =>
            api.getPipelineParams({ lineId: t.lineId, num: t.num, signal })
              .then((data) => ({ key: t.key, cacheKey: t.cacheKey, params: extractContainerParams(data) }))
              .catch(() => ({ key: t.key, cacheKey: t.cacheKey, params: null })),
          ),
        ),
      ]);

      const pipelineNodes = {};
      for (const n of nodeSettled) {
        pipelineNodes[n.key] = n.nodes;
      }

      const pipelineParams = {};
      for (const p of paramSettled) {
        if (myGen === cacheGeneration && p.params) {
          paramsCache.set(p.cacheKey, p.params);
        }
        if (p.params) pipelineParams[p.key] = p.params;
      }
      // 补回已命中缓存的容器参数
      for (const req of requests) {
        const lg = serverLogGroups[req.id] ?? null;
        const ref = resolvePipelineRef(req, lg);
        if (ref.lineId && ref.buildNum) {
          const k = `${ref.lineId}|${ref.buildNum}`;
          const cached = paramsCache.get(`${authState.sessionKey}|${k}`);
          if (cached && !pipelineParams[k]) pipelineParams[k] = cached;
        }
        for (const g of (lg?.groupServerLogs || [])) {
          for (const s of (g.serverLogs || [])) {
            const sref = resolvePipelineRef(req, lg, s);
            if (sref.lineId && sref.buildNum) {
              const k = `${sref.lineId}|${sref.buildNum}`;
              const cached = paramsCache.get(`${authState.sessionKey}|${k}`);
              if (cached && !pipelineParams[k]) pipelineParams[k] = cached;
            }
          }
        }
      }

      return {
        ok: true,
        endpointKind: runtime.endpointKind,
        isLoopbackEndpoint: runtime.isLoopbackEndpoint,
        groupId: cleanId,
        requests,
        serverLogGroups,
        pipelineNodes,
        pipelineParams,
        refreshedAt: Date.now(),
      };
    } finally {
      tracked.release();
    }
  }

  async function getDeliveryJobLog({ lineId, num } = {}) {
    runtime.assertActive();
    const cleanLine = String(lineId ?? '').trim();
    const cleanNum = validBuildNum(num);
    if (!cleanLine || !cleanNum) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少有效的流水线标识 lineId 或构建号 num');
    }

    await runtime.resolveAuthSession({ allowSignedOut: false });
    const tracked = runtime.trackController();
    try {
      const raw = await api.getJobJenkinsLogHtml({
        lineId: cleanLine,
        num: cleanNum,
        signal: tracked.controller.signal,
      });
      const consoleLog = typeof raw === 'string'
        ? raw
        : String(raw?.consoleLog ?? raw?.log ?? raw?.html ?? raw?.data?.consoleLog ?? '');
      return {
        ok: true,
        endpointKind: runtime.endpointKind,
        isLoopbackEndpoint: runtime.isLoopbackEndpoint,
        lineId: cleanLine,
        num: cleanNum,
        consoleLog,
      };
    } finally {
      tracked.release();
    }
  }

  return Object.freeze({
    getDeliveryOptions,
    getDeliverySubSystems,
    getDeliveryGroups,
    getDeliveryGroupDetail,
    getDeliveryJobLog,
  });
}
