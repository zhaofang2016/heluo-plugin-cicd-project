/**
 * 交付（CICD）域同源 HTTP 路由表：
 *   `/cicd/test-releases`、`/cicd/test-releases/submit`、`/cicd/test-releases/:applyId`、
 *   `/cicd/ci/pipelines`、`/cicd/ci/runs`、`/cicd/cd/pipelines`、`/cicd/systems`。
 */
import { ERROR_CODES, WorkbenchError } from '../../shared/errors.mjs';

const pad2 = (n) => String(n).padStart(2, '0');

function dateOnly(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDay(text, name) {
  const day = String(text ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `${name} 日期格式必须为 YYYY-MM-DD`);
  }
  return day;
}

/**
 * 解析测试发版申请时间窗：仅支持日期段，缺省为昨天到今天（与工作台一致）。
 *
 * @param {URLSearchParams | undefined} params
 * @param {Date} [now]
 */
export function resolveReleaseWindow(params, now = new Date()) {
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const startDay = parseDay(params?.get('applyDateFrom') || dateOnly(yesterday), 'applyDateFrom');
  const endDay = parseDay(params?.get('applyDateTo') || dateOnly(now), 'applyDateTo');
  return {
    applyStartTime: startDay,
    applyEndTime: endDay,
  };
}

function parseIntStrict(raw, fallback, min, max, name) {
  if (raw === null || raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new WorkbenchError(ERROR_CODES.BAD_REQUEST, `${name} 必须在 ${min}-${max} 之间`);
  }
  return n;
}

/**
 * 声明交付（CICD）域路由。
 *
 * @param {{
 *   queryTestReleases: Function,
 *   getTestReleaseDetail: Function,
 *   submitTestRelease: Function,
 *   queryPipelineRecords: Function,
 *   queryPipelineRunExtras: Function,
 * }} service
 * @param {{ toIntOrDefault: Function }} helpers
 */
export function createCicdRoutes(service, helpers) {
  const { toIntOrDefault, parseJsonBody } = helpers;

  return [
    {
      path: '/cicd/systems',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.listCicdSystems({ search: params?.get('search') || '' });
      },
    },
    {
      path: '/cicd/test-releases',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        const window = resolveReleaseWindow(params);
        return service.queryTestReleases({
          ...window,
          deployEnv: params?.get('deployEnv') || '',
          deployType: params?.get('deployType') || '',
          deployVersion: params?.get('deployVersion') || '',
          signName: params?.get('signName') || '',
          applyUser: params?.get('applyUser') || '',
          applyId: params?.get('applyId') || '',
          subSystemId: params?.get('subSystemId') || '',
          systemId: params?.get('systemId') || '',
          projectId: params?.get('projectId') || '',
          page: toIntOrDefault(params?.get('page'), 1, 1, 200),
          size: toIntOrDefault(params?.get('size'), 20, 1, 100),
        });
      },
    },
    {
      path: '/cicd/test-releases/submit',
      methods: ['POST'],
      allow: 'POST',
      async handler({ rawBody }) {
        return service.submitTestRelease({ payload: parseJsonBody(rawBody) });
      },
    },
    {
      path: '/cicd/test-releases/:applyId',
      methods: ['GET'],
      allow: 'GET',
      async handler({ pathParams }) {
        return service.getTestReleaseDetail({ applyId: pathParams?.applyId || '' });
      },
    },
    {
      path: '/cicd/ci/pipelines',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.queryPipelineRecords({
          kind: 'ci',
          teamId: params?.get('teamId') || '',
          systemId: params?.get('systemId') || '',
          subSystemId: params?.get('subSystemId') || '',
          env: params?.get('env') || '',
          page: parseIntStrict(params?.get('page'), 1, 1, 10000, 'page'),
          size: parseIntStrict(params?.get('size'), 10, 1, 100, 'size'),
          startTimeFrom: params?.get('startTimeFrom') || '',
          startTimeTo: params?.get('startTimeTo') || '',
          result: params?.get('result') || '',
        });
      },
    },
    {
      path: '/cicd/ci/runs',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.queryPipelineRunExtras({
          lineId: params?.get('lineId') || '',
          start: parseIntStrict(params?.get('start'), 0, 0, 10000, 'start'),
          limit: parseIntStrict(params?.get('limit'), 10, 1, 50, 'limit'),
        });
      },
    },
    {
      path: '/cicd/cd/pipelines',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.queryPipelineRecords({
          kind: 'cd',
          systemId: params?.get('systemId') || '',
          subSystemId: params?.get('subSystemId') || '',
          env: params?.get('env') || '',
          start: parseIntStrict(params?.get('start'), 0, 0, 1000, 'start'),
          limit: parseIntStrict(params?.get('limit'), 10, 1, 50, 'limit'),
        });
      },
    },
  ];
}
