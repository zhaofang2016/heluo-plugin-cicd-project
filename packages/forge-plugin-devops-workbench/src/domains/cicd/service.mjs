/**
 * 交付（CICD）域业务编排：
 *   1. 测试发版记录查询（申请时间窗必填且跨度 ≤ 90 天）与详情聚合；
 *   2. 触发参数反推（FDOP1701 flowData.params 申请侧 + validateNumber → getParams 构建侧互证）；
 *   3. CI 按分队经 `team/build/runs` 返回跨流水线、按构建时间倒序的扁平构建历史（只读）；
 *      CD 仍经 `pipeLine/list` + `job/runs` 聚合（只读）。
 *
 * 严格约束：不把上游裸返回或错误原文透传为未受控文案，不猜测时间字段，不内置任何 Mock 数据。
 */
import { ERROR_CODES, toErrorEnvelope, WorkbenchError } from '../../shared/errors.mjs';
import { createCicdApi } from './api.mjs';

export const CI_PIPELINE_ENVS = Object.freeze(['CI', 'Feature-Build', 'Database-Modification']);
export const MAX_RELEASE_WINDOW_DAYS = 90;
export const DEPLOY_STATUS_TEXT = Object.freeze({
  '0': '待打包',
  '1': '编译成功',
  '2': '编译失败',
  '3': '部署成功',
  '4': '部署失败',
  '5': '已申请',
  '6': '等待处理',
  '8': '等待验证',
});

const DAY_MS = 86400000;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function safeText(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function cleanUpstreamMessage(raw) {
  return String(raw ?? '')
    .replace(/[\r\n\t]+/gu, ' ')
    .replace(/<[^>]*>/gu, '')
    .trim()
    .slice(0, 160);
}

function ensureResult(raw, routeKey, requestId) {
  if (isPlainObject(raw) && 'code' in raw) {
    const code = Number(raw.code);
    if (Number.isFinite(code) && code !== 0) {
      const message = cleanUpstreamMessage(raw.message);
      throw new WorkbenchError(
        ERROR_CODES.BAD_REQUEST,
        message || `DOP 平台返回业务错误（${routeKey}）`,
        { upstream: 'dop-api', requestId },
      );
    }
  }
  if (raw === null || typeof raw !== 'object') {
    throw new WorkbenchError(ERROR_CODES.UPSTREAM_SCHEMA_DRIFT, undefined, {
      upstream: 'dop-api',
      requestId,
    });
  }
  return raw;
}

function parseDateMs(value, fieldName) {
  const text = safeText(value);
  if (!text) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `缺少必填参数 ${fieldName}`);
  }
  const isoLike = text.includes('T') ? text : text.replace(' ', 'T');
  const ms = Date.parse(isoLike);
  if (!Number.isFinite(ms)) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `${fieldName} 日期格式不合法`);
  }
  return ms;
}

function validateReleaseWindow(applyStartTime, applyEndTime) {
  const startMs = parseDateMs(applyStartTime, 'applyStartTime');
  const endMs = parseDateMs(applyEndTime, 'applyEndTime');
  if (endMs < startMs) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '申请结束日期不能早于开始日期');
  }
  if ((endMs - startMs) > MAX_RELEASE_WINDOW_DAYS * DAY_MS) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `申请日期相差不能大于${MAX_RELEASE_WINDOW_DAYS}天！`);
  }
  return { startMs, endMs };
}

function buildReleaseCondition({
  applyStartTime,
  applyEndTime,
  deployEnv,
  deployType,
  deployVersion,
  signName,
  applyUser,
  applyId,
  subSystemId,
  systemId,
  projectId,
}) {
  const condition = {
    applyStartTime: safeText(applyStartTime),
    applyEndTime: safeText(applyEndTime),
  };
  const optional = {
    deployEnv,
    deployType,
    deployVersion,
    signName,
    applyUser,
    applyId,
    subSystemId,
    systemId,
    projectId,
  };
  for (const [key, value] of Object.entries(optional)) {
    const text = safeText(value);
    if (text) condition[key] = text;
  }
  return condition;
}

function splitNamedHierarchy(rawName) {
  const name = safeText(rawName);
  const dotAt = name.indexOf('.');
  if (dotAt > 0 && dotAt < name.length - 1) {
    return { systemName: name.slice(0, dotAt), subSystemName: name };
  }
  return { systemName: '', subSystemName: name };
}

function normalizeReleaseContent(raw) {
  const src = isPlainObject(raw) ? raw : {};
  const entities = Array.isArray(src.deployTypeEntities)
    ? src.deployTypeEntities.map((item) => safeText(item)).filter(Boolean)
    : [];
  const functionContents = Array.isArray(src.functionContents)
    ? src.functionContents.map((fc) => {
      const entry = isPlainObject(fc) ? fc : {};
      const changes = Array.isArray(entry.systemChanges) ? entry.systemChanges : [];
      return {
        releaseNum: safeText(entry.releaseNum),
        releaseName: safeText(entry.releaseName),
        releaseDate: safeText(entry.releaseDate),
        systemChanges: changes.filter(isPlainObject).map((change) => ({
          code: safeText(change.code),
          summary: safeText(change.summary),
          storyCode: safeText(change.storyCode),
          systemChangeModeName: safeText(change.systemChangeModeName),
        })),
      };
    })
    : [];
  const defectRepairs = Array.isArray(src.defectRepairs)
    ? src.defectRepairs.filter(isPlainObject).map((item) => ({
      defectNum: safeText(item.defectNum),
      defectName: safeText(item.defectName),
      storyCode: safeText(item.storyCode),
    }))
    : [];
  return { deployTypeEntities: entities, functionContents, defectRepairs };
}

function normalizeReleaseRecord({
  applyId = '',
  deployVersion = null,
  deployType = '',
  deployEnv = '',
  releaseTypeId = '',
  codeBase = '',
  codeSub = '',
  applyTime = '',
  planDate = '',
  applyUser = '',
  userName = '',
  deployStatus = '',
  deployStatusFlag = '',
  componentName = '',
  subSystemId = '',
  systemId = '',
  subSystemInfo = null,
  releaseContent = null,
}) {
  const info = isPlainObject(subSystemInfo) ? subSystemInfo : {};
  const flag = safeText(deployStatusFlag);
  const { systemName, subSystemName } = splitNamedHierarchy(info.name || '');
  const content = normalizeReleaseContent(releaseContent);
  const scheduleNo = content.functionContents[0]?.releaseNum || safeText(deployVersion) || '-';
  return Object.freeze({
    applyId: safeText(applyId),
    componentName: safeText(componentName),
    subSystemId: safeText(subSystemId) || safeText(info.id),
    systemId: safeText(systemId) || safeText(info.systemId),
    subSystemCode: safeText(info.code) || safeText(componentName),
    systemName,
    subSystemName,
    deployEnv: safeText(deployEnv),
    deployType: safeText(deployType),
    releaseTypeId: safeText(releaseTypeId),
    deployVersion: deployVersion === undefined ? null : deployVersion,
    codeBase: safeText(codeBase) || safeText(info.codeRepositoryPath),
    codeSub: safeText(codeSub),
    deployStatus: safeText(deployStatus) || DEPLOY_STATUS_TEXT[flag] || '',
    deployStatusFlag: flag,
    applyTime: safeText(applyTime),
    planDate: safeText(planDate),
    applyUser: safeText(applyUser),
    userName: safeText(userName),
    releaseScheduleNo: scheduleNo,
    releaseContent: content,
  });
}

function recordFromListRow(row, detail, content) {
  const r = isPlainObject(row) ? row : {};
  const det = isPlainObject(detail) ? detail : {};
  const deploy = isPlainObject(det.deploy) ? det.deploy : {};
  const pick = (a, b, fallback = '') => (a !== undefined && a !== null && a !== '' ? a : (b !== undefined && b !== null && b !== '' ? b : fallback));
  return normalizeReleaseRecord({
    applyId: pick(r.applyId, deploy.applyId),
    componentName: pick(r.componentName, deploy.componentName, det.subSystemInfo?.code),
    deployVersion: pick(r.deployVersion, deploy.deployVersion, null),
    deployType: pick(r.deployType, deploy.deployType),
    deployEnv: pick(r.deployEnv, deploy.deployEnv),
    releaseTypeId: pick(r.releaseTypeId, ''),
    codeBase: pick(r.codeBase, deploy.codeBaseName, det.subSystemInfo?.codeRepositoryPath),
    codeSub: pick(r.codeSub, deploy.codeSub),
    applyTime: pick(r.applyTime, deploy.applyDate),
    planDate: pick(r.planDate, deploy.planDate),
    applyUser: pick(r.applyUser, deploy.applyUserCode),
    userName: pick(r.userName, deploy.applyUserName),
    deployStatus: pick(r.deployStatus, ''),
    deployStatusFlag: pick(r.deployStatusFlag, deploy.deployStatus),
    subSystemId: pick(r.subSystemId, det.subSystemInfo?.id),
    systemId: pick(r.systemId, det.subSystemInfo?.systemId),
    subSystemInfo: det.subSystemInfo,
    releaseContent: content,
  });
}

function recordFromDeployDetail(detail, content, extra = {}) {
  const det = isPlainObject(detail) ? detail : {};
  const deploy = isPlainObject(det.deploy) ? det.deploy : {};
  const info = isPlainObject(det.subSystemInfo) ? det.subSystemInfo : {};
  return normalizeReleaseRecord({
    applyId: safeText(extra.applyId) || safeText(deploy.applyId),
    componentName: safeText(deploy.componentName) || safeText(info.code),
    deployVersion: deploy.deployVersion ?? null,
    deployType: deploy.deployType,
    deployEnv: deploy.deployEnv,
    releaseTypeId: safeText(extra.releaseTypeId),
    codeBase: deploy.codeBaseName || info.codeRepositoryPath,
    codeSub: deploy.codeSub,
    applyTime: deploy.applyDate,
    planDate: deploy.planDate,
    applyUser: deploy.applyUserCode,
    userName: deploy.applyUserName,
    deployStatus: DEPLOY_STATUS_TEXT[safeText(deploy.deployStatus)] || '',
    deployStatusFlag: deploy.deployStatus,
    subSystemId: info.id || deploy.subSystemId,
    systemId: info.systemId,
    subSystemInfo: info,
    releaseContent: content,
  });
}

function recordFromDeployInfo(info, detail, content, extra = {}) {
  const d = isPlainObject(info) ? info : {};
  const det = isPlainObject(detail) ? detail : {};
  const infoRow = isPlainObject(det.subSystemInfo) ? det.subSystemInfo : {};
  const flag = safeText(d.deployStatus);
  return normalizeReleaseRecord({
    applyId: safeText(extra.applyId) || safeText(d.applyId),
    componentName: safeText(d.componentName) || safeText(infoRow.code),
    deployVersion: d.deployVersion ?? null,
    deployType: d.deployType,
    deployEnv: d.deployEnv,
    releaseTypeId: safeText(extra.releaseTypeId),
    codeBase: d.codeBaseName || infoRow.codeRepositoryPath,
    codeSub: d.codeSub,
    applyTime: d.applyDate,
    planDate: d.planDate,
    applyUser: d.applyUserCode,
    userName: d.applyUserName,
    deployStatus: DEPLOY_STATUS_TEXT[flag] || '',
    deployStatusFlag: flag,
    subSystemId: d.subSystemId || infoRow.id,
    systemId: infoRow.systemId,
    subSystemInfo: infoRow,
    releaseContent: content,
  });
}

function normalizeFlowParams(flowRaw) {
  if (!isPlainObject(flowRaw)) return { params: {}, flowTaskId: '' };
  if ('code' in flowRaw && Number(flowRaw.code) !== 0) return { params: {}, flowTaskId: '' };
  const flow = isPlainObject(flowRaw.data) ? flowRaw.data : flowRaw;
  const flowData = isPlainObject(flow.data) ? flow.data : {};
  const rawParams = isPlainObject(flowData.params) ? flowData.params : {};
  const params = {};
  for (const [key, value] of Object.entries(rawParams)) {
    if (typeof key !== 'string' || key === '') continue;
    if (value === null || value === undefined) {
      params[key] = '';
    } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      params[key] = String(value);
    }
  }
  return { params, flowTaskId: safeText(flow.taskId) };
}

function extractBuildNum(raw) {
  if (!isPlainObject(raw)) return null;
  if ('code' in raw && Number(raw.code) !== 0) return null;
  const value = raw.data?.number;
  const num = safeText(value);
  return num || null;
}

function normalizeBuildParams(raw) {
  if (!isPlainObject(raw) || ('code' in raw && Number(raw.code) !== 0)) return [];
  if (!Array.isArray(raw.data)) return [];
  return raw.data.filter(isPlainObject).map((item) => ({
    name: safeText(item.name),
    value: item.value === null || item.value === undefined ? '' : String(item.value),
    type: safeText(item.type),
    options: Array.isArray(item.options) ? item.options : null,
    selectd: Boolean(item.selectd),
  }));
}

function paramValue(list, name) {
  if (!Array.isArray(list)) return '';
  const hit = list.find((item) => item && item.name === name);
  return hit ? safeText(hit.value) : '';
}

function normalizePipeline(raw) {
  const p = isPlainObject(raw) ? raw : {};
  const subSystemCode = safeText(p.subSystemCode);
  const systemCode = safeText(p.systemCode) || subSystemCode.split('.')[0] || '';
  return {
    id: safeText(p.id),
    pipelineId: safeText(p.pipelineId),
    env: safeText(p.env),
    jenkinsName: safeText(p.jenkinsName) || subSystemCode,
    lineIp: safeText(p.lineIp),
    subSystemId: safeText(p.subSystemId),
    subSystemCode,
    systemCode,
    teamId: safeText(p.teamId ?? p.team?.id),
    teamName: safeText(p.teamName ?? p.team?.name),
  };
}

function parseStartTime(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const text = safeText(raw);
  if (!text) return 0;
  if (/^\d+$/u.test(text)) return Number(text) || 0;
  const ms = Date.parse(text.includes('T') ? text : text.replace(' ', 'T'));
  return Number.isFinite(ms) ? ms : 0;
}

function normalizeRun(raw) {
  const r = isPlainObject(raw) ? raw : {};
  const trigger = isPlainObject(r.triggerInfo) ? r.triggerInfo : {};
  const artifacts = Array.isArray(r.artifacts) ? r.artifacts.filter(isPlainObject) : [];
  return {
    buildNum: Number(r.buildNum),
    teamId: safeText(r.teamId ?? r.team?.id),
    teamName: safeText(r.teamName ?? r.team?.name),
    state: safeText(r.state),
    result: safeText(r.result),
    triggerInfo: {
      content: safeText(trigger.content),
      url: safeText(trigger.url),
    },
    startTime: r.startTime ?? 0,
    startTimeMs: parseStartTime(r.startTime),
    durationInMillis: Number(r.durationInMillis) || 0,
    gitBranchName: safeText(r.gitBranchName),
    gitCommitId: safeText(r.gitCommitId),
    artifacts: artifacts.map((item) => ({
      name: safeText(item.name),
      size: item.size === null || item.size === undefined ? '' : String(item.size),
      path: safeText(item.path),
      downlodaPath: safeText(item.downlodaPath),
    })),
    foundFailureCauses: Array.isArray(r.foundFailureCauses)
      ? r.foundFailureCauses.map((item) => safeText(item)).filter(Boolean)
      : [],
    sonarqubeDashboardUrl: safeText(r.sonarqubeDashboardUrl),
  };
}

function derivePipelineName(lineIp, subSystemCode) {
  const clean = safeText(lineIp).replace(/\/+$/u, '');
  if (clean) {
    const parts = clean.split('/').filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1];
  }
  return safeText(subSystemCode);
}

function validateDateTimeParam(value, fieldName) {
  const text = safeText(value);
  if (!text) return '';
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/u.test(text)) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `${fieldName} 必须为 YYYY-MM-DD HH:mm:ss 格式`);
  }
  return text;
}

function normalizeTeamRun(raw) {
  const r = isPlainObject(raw) ? raw : {};
  const lineIp = safeText(r.lineIp);
  const subSystemCode = safeText(r.subSystemCode);
  return {
    ...normalizeRun(r),
    lineId: safeText(r.lineId),
    pipelineId: safeText(r.pipelineId),
    pipelineName: safeText(r.pipelineName) || derivePipelineName(lineIp, subSystemCode),
    lineIp,
    subSystemCode,
    systemCode: safeText(r.systemCode) || subSystemCode.split('.')[0] || '',
    subSystemId: safeText(r.subSystemId),
    pipelineType: safeText(r.pipelineType ?? r.env),
    teamId: safeText(r.teamId),
    teamName: safeText(r.teamName ?? r.team?.name),
    teamMatch: r.teamMatch === undefined ? 1 : Number(r.teamMatch) || 0,
  };
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  async function run() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await worker(items[index], index);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i += 1) workers.push(run());
  await Promise.all(workers);
  return results;
}

/**
 * 创建交付（CICD）域服务实例。
 *
 * @param {{ runtime: ReturnType<import('../../shared/session-runtime.mjs').createSessionRuntime>, logger?: Function }} options
 */
export function createCicdDomain({ runtime, logger }) {
  const api = createCicdApi(() => runtime.dopClient);

  async function enrichListRows(rows, { signal, requestId }) {
    return mapLimit(rows, 6, async (row) => {
      const applyId = safeText(row?.applyId);
      if (!applyId) return recordFromListRow(row, null, null);
      const [detailSettled, contentSettled] = await Promise.allSettled([
        api.getReleaseDetail({ applyId, signal, requestId }),
        api.getReleaseContent({ applyId, signal, requestId }),
      ]);
      let detail = null;
      if (detailSettled.status === 'fulfilled') {
        try {
          const ensured = ensureResult(detailSettled.value, 'cicd.release.detail', requestId);
          detail = isPlainObject(ensured.data) ? ensured.data : null;
        } catch (err) {
          logger?.('workbench.cicd.detail_degraded', { routeKey: 'cicd.release.detail', applyId, code: err?.code });
        }
      }
      let content = null;
      if (contentSettled.status === 'fulfilled') {
        try {
          const ensured = ensureResult(contentSettled.value, 'cicd.release.content', requestId);
          content = ensured.data ?? null;
        } catch (err) {
          logger?.('workbench.cicd.content_degraded', { routeKey: 'cicd.release.content', applyId, code: err?.code });
        }
      }
      return recordFromListRow(row, detail, content);
    });
  }

  async function queryTestReleases({
    applyStartTime,
    applyEndTime,
    deployEnv = '',
    deployType = '',
    deployVersion = '',
    signName = '',
    applyUser = '',
    applyId = '',
    subSystemId = '',
    systemId = '',
    projectId = '',
    page = 1,
    size = 10,
  } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    validateReleaseWindow(applyStartTime, applyEndTime);
    if (!Number.isInteger(page) || page < 1) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'page 必须为正整数');
    }
    if (!Number.isInteger(size) || size < 1 || size > 100) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'size 必须在 1-100 之间');
    }
    const condition = buildReleaseCondition({
      applyStartTime,
      applyEndTime,
      deployEnv,
      deployType,
      deployVersion,
      signName,
      applyUser,
      applyId,
      subSystemId,
      systemId,
      projectId,
    });

    const tracked = runtime.trackController();
    try {
      const raw = await api.queryReleasePage({
        condition,
        page,
        size,
        signal: tracked.controller.signal,
      });
      const ensured = ensureResult(raw, 'cicd.release.list');
      const rows = Array.isArray(ensured.data) ? ensured.data : [];
      const items = await enrichListRows(rows, { signal: tracked.controller.signal });
      return {
        ok: true,
        items,
        total: Number(ensured.total ?? items.length) || 0,
        page,
        size,
        condition,
      };
    } finally {
      tracked.release();
    }
  }

  async function resolveBuildParams({ applyId, buildNum, subSystemId, deployEnv, signal }) {
    if (!buildNum) return { lineId: '', buildParams: [] };
    let pipelines = [];
    try {
      const raw = await api.listPipelines({
        page: 1,
        size: 50,
        subSystemId,
        signal,
      });
      const ensured = ensureResult(raw, 'cicd.pipeline.list');
      pipelines = (Array.isArray(ensured.data) ? ensured.data : [])
        .filter(isPlainObject)
        .map(normalizePipeline)
        .filter((p) => p.id);
    } catch (err) {
      logger?.('workbench.cicd.pipeline_lookup_degraded', { code: err?.code });
      return { lineId: '', buildParams: [] };
    }

    const rank = (p) => {
      if (deployEnv && p.env === deployEnv) return 0;
      if (CI_PIPELINE_ENVS.includes(p.env)) return 1;
      return 2;
    };
    pipelines.sort((a, b) => rank(a) - rank(b));
    let fallbackPick = null;
    for (const pipeline of pipelines.slice(0, 12)) {
      let candidate = null;
      try {
        const rawParams = await api.getBuildParams({ num: buildNum, lineId: pipeline.id, signal });
        const ensured = ensureResult(rawParams, 'cicd.pipeline.params');
        const list = normalizeBuildParams(ensured);
        if (list.length === 0) continue;
        candidate = { lineId: pipeline.id, buildParams: list };
      } catch (err) {
        logger?.('workbench.cicd.build_params_degraded', { lineId: pipeline.id, code: err?.code });
        continue;
      }
      if (!candidate) continue;
      const matchesApply = candidate.buildParams.some(
        (item) => item.name === 'applyID' && safeText(item.value) === applyId,
      );
      if (matchesApply) return candidate;
      if (!fallbackPick) fallbackPick = candidate;
    }
    return fallbackPick || { lineId: '', buildParams: [] };
  }

  async function getTestReleaseDetail({ applyId } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    const cleanId = safeText(applyId);
    if (!cleanId) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少测试发版记录标识 applyId');
    }
    const tracked = runtime.trackController();
    const signal = tracked.controller.signal;
    try {
      const [detailSettled, contentSettled, flowSettled, numberSettled] = await Promise.allSettled([
        api.getReleaseDetail({ applyId: cleanId, signal }),
        api.getReleaseContent({ applyId: cleanId, signal }),
        api.getFlowData({ workItemId: cleanId, signal }),
        api.validateBuildNumber({ applyId: cleanId, signal }),
      ]);

      let detail = null;
      if (detailSettled.status === 'fulfilled') {
        const ensured = ensureResult(detailSettled.value, 'cicd.release.detail');
        detail = isPlainObject(ensured.data) ? ensured.data : null;
      }

      let content = null;
      if (contentSettled.status === 'fulfilled') {
        try {
          const ensured = ensureResult(contentSettled.value, 'cicd.release.content');
          content = ensured.data ?? null;
        } catch (err) {
          logger?.('workbench.cicd.content_degraded', { routeKey: 'cicd.release.content', applyId: cleanId, code: err?.code });
        }
      }

      let record = detail
        ? recordFromDeployDetail(detail, content, { applyId: cleanId })
        : null;
      if (!record) {
        const infoRaw = await api.getReleaseInfo({ applyId: cleanId, signal });
        if (!infoRaw || typeof infoRaw !== 'object') {
          throw new WorkbenchError(ERROR_CODES.ITEM_NOT_FOUND, '未查询到对应的测试发版记录');
        }
        record = recordFromDeployInfo(infoRaw, null, content, { applyId: cleanId });
      }

      const flowParamsInfo = flowSettled.status === 'fulfilled'
        ? normalizeFlowParams(flowSettled.value)
        : { params: {}, flowTaskId: '' };
      const buildNum = numberSettled.status === 'fulfilled'
        ? extractBuildNum(numberSettled.value)
        : null;
      const buildCtx = await resolveBuildParams({
        applyId: cleanId,
        buildNum,
        subSystemId: record.subSystemId,
        deployEnv: record.deployEnv,
        signal,
      });

      return {
        ok: true,
        applyId: cleanId,
        ...record,
        flowParams: flowParamsInfo.params,
        flowTaskId: flowParamsInfo.flowTaskId,
        buildNum,
        buildLineId: buildCtx.lineId,
        buildParams: buildCtx.buildParams,
        fallback: {
          deployEnv: record.deployEnv,
          branch: record.codeSub,
          module: paramValue(buildCtx.buildParams, 'moduleName'),
        },
      };
    } finally {
      tracked.release();
    }
  }

  async function reverseTestReleaseParams({ applyId } = {}) {
    const detail = await getTestReleaseDetail({ applyId });
    const buildSide = detail.buildNum
      ? (
        detail.buildParams.length > 0
          ? `getParams · #${detail.buildNum}${detail.buildLineId ? ` @ ${detail.buildLineId}` : ''}`
          : `validateNumber 命中 #${detail.buildNum}，但未定位到 getParams 对应流水线`
      )
      : 'validateNumber 未返回构建号，暂无构建侧参数';
    return {
      ok: true,
      applyId: detail.applyId,
      params: detail.flowParams,
      buildNum: detail.buildNum,
      buildParams: detail.buildParams,
      buildLineId: detail.buildLineId,
      fallback: detail.fallback,
      fieldSources: {
        params: 'FDOP1701 flowData.params（申请侧）',
        buildParams: buildSide,
        deploy: 'getDeployDetail.deploy / subSystemInfo',
        note: '构建侧 deployEnv / branchName 为 CI 构建 job 入参，与申请侧 deployEnv / codeSub 口径不同，不静默合并',
      },
    };
  }

  async function queryCiPipelineRecords({
    teamId = '',
    systemId = '',
    subSystemId = '',
    env = '',
    page = 1,
    size = 10,
    startTimeFrom = '',
    startTimeTo = '',
    result = '',
  } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    const cleanTeamId = safeText(teamId);
    if (!cleanTeamId) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少必填参数 teamId（顶栏分队 ID）');
    }
    if (!Number.isInteger(page) || page < 1) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'page 必须为正整数');
    }
    if (!Number.isInteger(size) || size < 1 || size > 100) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'size 必须在 1-100 之间');
    }
    const cleanEnv = safeText(env);
    if (cleanEnv && !CI_PIPELINE_ENVS.includes(cleanEnv)) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `CI 流水线 env 仅支持: ${CI_PIPELINE_ENVS.join(' / ')}`);
    }
    const from = validateDateTimeParam(startTimeFrom, 'startTimeFrom');
    const to = validateDateTimeParam(startTimeTo, 'startTimeTo');
    if (from && to && to < from) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'startTimeTo 不能早于 startTimeFrom');
    }
    const cleanResult = safeText(result);

    const tracked = runtime.trackController();
    try {
      const raw = await api.listTeamBuildRuns({
        teamId: cleanTeamId,
        page,
        size,
        env: cleanEnv,
        systemId: safeText(systemId),
        subSystemId: safeText(subSystemId),
        startTimeFrom: from,
        startTimeTo: to,
        result: cleanResult,
        signal: tracked.controller.signal,
      });
      const ensured = ensureResult(raw, 'cicd.pipeline.team_runs');
      const runs = (Array.isArray(ensured.data) ? ensured.data : [])
        .filter(isPlainObject)
        .map(normalizeTeamRun)
        .sort((a, b) => (b.startTimeMs || 0) - (a.startTimeMs || 0)
          || (Number(b.buildNum) || 0) - (Number(a.buildNum) || 0));

      const groups = new Map();
      for (const run of runs) {
        const key = `${run.subSystemCode}|${run.pipelineType}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            key,
            subSystemCode: run.subSystemCode,
            systemCode: run.systemCode,
            subSystemId: run.subSystemId,
            pipelineType: run.pipelineType,
            pipelineName: run.pipelineName,
            project: run.pipelineName,
            lineIp: run.lineIp,
            lineId: run.lineId,
            lineIds: [],
            runs: [],
          };
          groups.set(key, group);
        }
        if (run.lineId && !group.lineIds.includes(run.lineId)) group.lineIds.push(run.lineId);
        if (!group.lineId && run.lineId) group.lineId = run.lineId;
        group.runs.push(run);
      }
      const items = Array.from(groups.values())
        .map((group) => ({
          ...group,
          runs: [...group.runs].sort((a, b) => (b.startTimeMs || 0) - (a.startTimeMs || 0)
            || (Number(b.buildNum) || 0) - (Number(a.buildNum) || 0)),
          latestRun: group.runs[0] || null,
        }))
        .sort((a, b) => `${a.subSystemCode}|${a.pipelineType}`.localeCompare(`${b.subSystemCode}|${b.pipelineType}`));

      return {
        ok: true,
        kind: 'ci',
        envs: [...CI_PIPELINE_ENVS],
        items,
        runs,
        total: Number(ensured.total ?? runs.length) || 0,
        page,
        size,
        partialErrors: [],
      };
    } finally {
      tracked.release();
    }
  }

  /**
   * 方案 X 第二步：按流水线 lineId 复用 GET /pipeline/2/job/runs（契约不变，仅 lineId/start/limit）。
   * 一次返回触发人/分支/提交与 artifacts[]；插件按 A/B 两阶段渲染回填卡片，不增加请求、不引入上游未支持的入参。
   */
  async function queryPipelineRunExtras({ lineId = '', start = 0, limit = 10 } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    const cleanLineId = safeText(lineId);
    if (!cleanLineId) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '缺少必填参数 lineId');
    }
    if (!Number.isInteger(start) || start < 0) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'start 必须为非负整数');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'limit 必须在 1-50 之间');
    }
    const tracked = runtime.trackController();
    try {
      const raw = await api.listPipelineRuns({
        lineId: cleanLineId,
        start,
        limit,
        signal: tracked.controller.signal,
      });
      const ensured = ensureResult(raw, 'cicd.pipeline.runs');
      const items = (Array.isArray(ensured.data) ? ensured.data : [])
        .filter(isPlainObject)
        .map((run) => {
          const normalized = normalizeRun(run);
          // BASIC_METRICS（team/build/runs）缺 triggerInfo/gitBranchName/gitCommitId 落库列，
          // 第二步复用 job/runs 时一次带出供列表卡片与详情回填
          return {
            buildNum: normalized.buildNum,
            triggerInfo: normalized.triggerInfo,
            gitBranchName: normalized.gitBranchName,
            gitCommitId: normalized.gitCommitId,
            artifacts: normalized.artifacts,
          };
        })
        .filter((item) => Number.isFinite(item.buildNum));
      return { ok: true, lineId: cleanLineId, items };
    } finally {
      tracked.release();
    }
  }

  async function queryPipelineRecords({
    kind = 'ci',
    systemId = '',
    subSystemId = '',
    env = '',
    start = 0,
    limit = 10,
    ...teamOptions
  } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    if (kind !== 'ci' && kind !== 'cd') {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `不支持的流水线类型: ${String(kind)}`);
    }
    if (kind === 'ci') {
      return queryCiPipelineRecords({ systemId, subSystemId, env, ...teamOptions });
    }
    if (!Number.isInteger(start) || start < 0) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'start 必须为非负整数');
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, 'limit 必须在 1-50 之间');
    }
    const cleanEnv = safeText(env);
    if (cleanEnv && CI_PIPELINE_ENVS.includes(cleanEnv)) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `${cleanEnv} 属于 CI 类环境，不属于 CD 流水线`);
    }
    const matchesKind = (pipelineEnv) => !CI_PIPELINE_ENVS.includes(pipelineEnv);

    const tracked = runtime.trackController();
    const signal = tracked.controller.signal;
    try {
      const raw = await api.listPipelines({
        page: 1,
        size: 100,
        systemId,
        subSystemId,
        signal,
      });
      const ensured = ensureResult(raw, 'cicd.pipeline.list');
      const pipelines = (Array.isArray(ensured.data) ? ensured.data : [])
        .filter(isPlainObject)
        .map(normalizePipeline)
        .filter((p) => p.id && matchesKind(p.env) && (!cleanEnv || p.env === cleanEnv));

      const partialErrors = [];
      const groups = new Map();
      const results = await Promise.allSettled(
        pipelines.map(async (pipeline) => {
          const runsRaw = await api.listPipelineRuns({
            lineId: pipeline.id,
            start,
            limit,
            signal,
          });
          const runsEnsured = ensureResult(runsRaw, 'cicd.pipeline.runs');
          const runs = (Array.isArray(runsEnsured.data) ? runsEnsured.data : [])
            .filter(isPlainObject)
            .map((run) => ({
              ...normalizeRun(run),
              lineId: pipeline.id,
              pipelineId: pipeline.pipelineId,
              pipelineName: pipeline.jenkinsName,
              subSystemCode: pipeline.subSystemCode,
              systemCode: pipeline.systemCode,
              subSystemId: pipeline.subSystemId,
              pipelineType: pipeline.env,
              teamId: run.teamId || pipeline.teamId,
              teamName: run.teamName || pipeline.teamName,
            }));
          return { pipeline, runs };
        }),
      );

      results.forEach((settled, index) => {
        const pipeline = pipelines[index];
        if (settled.status !== 'fulfilled') {
          const env = toErrorEnvelope(settled.reason, { partialData: null });
          const errorItem = {
            domain: 'dop',
            routeKey: 'cicd.pipeline.runs',
            lineId: pipeline.id,
            ...env.error,
          };
          partialErrors.push(errorItem);
          logger?.('workbench.cicd.pipeline_runs_degraded', errorItem);
          return;
        }
        const { runs } = settled.value;
        const key = `${pipeline.subSystemCode}|${pipeline.env}`;
        let group = groups.get(key);
        if (!group) {
          group = {
            key,
            subSystemCode: pipeline.subSystemCode,
            systemCode: pipeline.systemCode,
            subSystemId: pipeline.subSystemId,
            pipelineType: pipeline.env,
            pipelineName: pipeline.jenkinsName,
            project: pipeline.jenkinsName,
            lineIp: pipeline.lineIp,
            lineId: pipeline.id,
            lineIds: [],
            runs: [],
          };
          groups.set(key, group);
        }
        if (pipeline.id && !group.lineIds.includes(pipeline.id)) group.lineIds.push(pipeline.id);
        group.runs.push(...runs);
      });

      const items = Array.from(groups.values())
        .map((group) => {
          const runsSorted = [...group.runs].sort((a, b) => (Number(b.buildNum) || 0) - (Number(a.buildNum) || 0));
          return {
            ...group,
            runs: runsSorted,
            latestRun: runsSorted[0] || null,
          };
        })
        .sort((a, b) => `${a.subSystemCode}|${a.pipelineType}`.localeCompare(`${b.subSystemCode}|${b.pipelineType}`));

      const runs = items
        .flatMap((group) => group.runs)
        .sort((a, b) => (b.startTimeMs || 0) - (a.startTimeMs || 0)
          || (Number(b.buildNum) || 0) - (Number(a.buildNum) || 0));

      return {
        ok: true,
        kind,
        envs: kind === 'ci' ? [...CI_PIPELINE_ENVS] : [],
        items,
        runs,
        partialErrors,
      };
    } finally {
      tracked.release();
    }
  }

  /** 系统字典：将 /scc/api/system/list 的裸数组归一化为 [{ id, code, name }]。 */
  async function listSystems({ search = '', signal, requestId } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    const raw = ensureResult(
      await api.listSystems({ search, signal, requestId }),
      'cicd.system.list',
      requestId,
    );
    const rows = Array.isArray(raw)
      ? raw
      : (Array.isArray(raw?.data) ? raw.data : (Array.isArray(raw?.items) ? raw.items : []));
    const items = rows
      .map((row) => ({
        id: safeText(row?.id),
        code: safeText(row?.code),
        name: safeText(row?.name),
      }))
      .filter((item) => item.id || item.code);
    return { items };
  }

  /** 发起测试发版：把草稿表单已确认的 FDOP1701 参数转发至 POST /odo/api/bizFlow/FDOP1701/start。 */
  async function submitTestRelease({ payload } = {}) {
    runtime.assertActive();
    runtime.resolveAuthSession({ allowSignedOut: false });
    if (!isPlainObject(payload) || !isPlainObject(payload.deploy)) {
      throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, '提交参数必须包含 deploy 对象');
    }
    const required = ['deployEnv', 'deployType', 'codeSub'];
    for (const key of required) {
      if (!safeText(payload.deploy[key])) {
        throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `缺少必填发版参数 deploy.${key}`);
      }
    }
    const tracked = runtime.trackController();
    try {
      const raw = await api.startFdop1701Release({
        body: payload,
        signal: tracked.controller.signal,
      });
      const ensured = ensureResult(raw, 'cicd.release.submit');
      return { ok: true, data: ensured.data ?? null };
    } finally {
      tracked.release();
    }
  }

  return Object.freeze({
    listSystems,
    queryTestReleases,
    getTestReleaseDetail,
    reverseTestReleaseParams,
    submitTestRelease,
    queryPipelineRecords,
    queryPipelineRunExtras,
  });
}
