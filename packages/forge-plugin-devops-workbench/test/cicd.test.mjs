import assert from 'node:assert/strict';
import test from 'node:test';

import { createWorkbenchHttpApi, WORKBENCH_API_PREFIX, WORKBENCH_REQUEST_HEADER } from '../src/http.mjs';
import { createWorkbenchService } from '../src/service.mjs';
import { buildWorkbenchTools, WORKBENCH_TOOLS } from '../src/tools.mjs';
import { ERROR_CODES } from '../src/shared/errors.mjs';

const APPLY_ID = 'aaaa1111bbbb2222cccc3333dddd4444';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function createCicdFetchStub({ withBuild = true } = {}) {
  const calls = [];
  const row = {
    applyId: APPLY_ID,
    componentName: 'DEMO.demo-web',
    deployVersion: null,
    deployType: '02',
    deployEnv: 'U8',
    codeBase: 'demo/demo-web',
    codeSub: 'release_demo',
    applyTime: '2026-12-10 10:00:00',
    planDate: '2026-12-12',
    applyUser: 'ex0001',
    userName: '演示用户1',
    deployStatus: '部署成功',
    deployStatusFlag: '3',
    releaseTypeId: 'choose_package',
    subSystemId: 'sub-1',
    systemId: 'sys-1',
    signName: 'sig-demo',
  };
  const detail = {
    deploy: {
      applyId: APPLY_ID,
      componentName: 'DEMO.demo-web',
      deployVersion: null,
      deployType: '02',
      deployEnv: 'U8',
      codeBaseName: 'demo/demo-web',
      codeSub: 'release_demo',
      applyDate: '2026-12-10 10:00:00',
      planDate: '2026-12-12',
      applyUserCode: 'ex0001',
      applyUserName: '演示用户1',
      deployStatus: '3',
      subSystemId: 'sub-1',
    },
    moduleName: '',
    releaseList: [],
    subSystemInfo: {
      id: 'sub-1',
      code: 'DEMO.demo-web',
      name: '演示系统.演示子系统',
      systemId: 'sys-1',
      codeRepositoryPath: 'demo/demo-web',
    },
  };
  const releaseContent = {
    deployTypeEntities: ['function_release'],
    functionContents: [
      {
        releaseNum: 'R-DEMO-001',
        releaseName: '演示发布内容',
        releaseDate: '20261212',
        systemChanges: [
          { code: 'CHG-1', summary: '演示变更', storyCode: 'US-1', systemChangeModeName: '代码开发' },
        ],
      },
    ],
    defectRepairs: [],
  };
  const pipelines = [
    {
      id: 'line-ci-1',
      pipelineId: 'job-ci-1',
      env: 'CI',
      jenkinsName: 'DEMO.demo-web',
      lineIp: 'https://ci.example/job/demo',
      subSystemId: 'sub-1',
      subSystemCode: 'DEMO.demo-web',
    },
    {
      id: 'line-feature-1',
      pipelineId: 'job-feature-1',
      env: 'Feature-Build',
      jenkinsName: 'OTHER.svc',
      lineIp: 'https://ci.example/job/other',
      subSystemId: 'sub-2',
      subSystemCode: 'OTHER.svc',
    },
    {
      id: 'line-cd-1',
      pipelineId: 'job-cd-1',
      env: 'U8',
      jenkinsName: 'DEMO.demo-web',
      lineIp: 'https://cd.example/job/demo',
      subSystemId: 'sub-1',
      subSystemCode: 'DEMO.demo-web',
    },
  ];
  const teamRuns = [
    {
      buildNum: 7,
      state: 'FINISHED',
      result: 'SUCCESS',
      triggerInfo: { content: 'Started by user demo', url: 'https://ci.example/job/demo-web/7/' },
      startTime: '2026-12-22 11:21:19',
      durationInMillis: 299813,
      gitBranchName: 'master',
      gitCommitId: 'abc123def456',
      artifacts: [], // 方案 X：team/build/runs 不返回制品，制品由前端第二步从 job/runs 补查
      foundFailureCauses: [],
      sonarqubeDashboardUrl: '',
      lineId: 'line-ci-1',
      pipelineId: 'job-ci-1',
      lineIp: 'https://ci.example/job/demo-web',
      subSystemCode: 'DEMO.demo-web',
      systemCode: 'DEMO',
      subSystemId: 'sub-1',
      pipelineType: 'CI',
      teamId: '10101',
      teamMatch: 1,
    },
    {
      buildNum: 6,
      state: 'FINISHED',
      result: 'FAILURE',
      triggerInfo: { content: 'Started by timer', url: 'https://ci.example/job/demo-web/6/' },
      startTime: '2026-12-22 10:00:00',
      durationInMillis: 120000,
      gitBranchName: 'master',
      gitCommitId: 'def789abc012',
      artifacts: [],
      foundFailureCauses: ['pipeline failed at stage: build'],
      sonarqubeDashboardUrl: '',
      lineId: 'line-ci-1',
      pipelineId: 'job-ci-1',
      lineIp: 'https://ci.example/job/demo-web',
      subSystemCode: 'DEMO.demo-web',
      systemCode: 'DEMO',
      subSystemId: 'sub-1',
      pipelineType: 'CI',
      teamId: '10101',
      teamMatch: 1,
    },
    {
      buildNum: 3,
      state: 'FINISHED',
      result: 'SUCCESS',
      triggerInfo: { content: 'Started by user demo', url: 'https://ci.example/job/other-svc/3/' },
      startTime: '2026-12-21 09:00:00',
      durationInMillis: 100000,
      gitBranchName: 'develop',
      gitCommitId: '111222333444',
      artifacts: [],
      foundFailureCauses: [],
      sonarqubeDashboardUrl: '',
      lineId: 'line-feature-1',
      pipelineId: 'job-feature-1',
      lineIp: 'https://ci.example/job/other-svc',
      subSystemCode: 'OTHER.svc',
      systemCode: 'OTHER',
      subSystemId: 'sub-2',
      pipelineType: 'Feature-Build',
      teamId: '10101',
      teamMatch: 1,
    },
  ];
  const runsByLine = {
    'line-ci-1': [
      {
        buildNum: 7,
        teamId: 'team-1',
        state: 'FINISHED',
        result: 'SUCCESS',
        triggerInfo: { content: 'Started by user demo', url: 'https://ci.example/job/demo/7/' },
        startTime: 1797541465745,
        durationInMillis: 299813,
        gitBranchName: 'master',
        gitCommitId: 'abc123def456',
        artifacts: [{ name: 'artifact.zip', size: '185885258', path: 'devops/demo/artifact.zip', downlodaPath: 'devops/demo/artifact.zip' }],
        foundFailureCauses: [],
      },
      {
        buildNum: 6,
        teamId: 'team-2',
        state: 'FINISHED',
        result: 'FAILURE',
        triggerInfo: { content: 'Started by timer', url: 'https://ci.example/job/demo/6/' },
        startTime: 1797450000000,
        durationInMillis: 120000,
        gitBranchName: 'master',
        gitCommitId: 'def789abc012',
        artifacts: [],
        foundFailureCauses: ['pipeline failed at stage: build'],
      },
    ],
    'line-feature-1': [
      {
        buildNum: 3,
        state: 'FINISHED',
        result: 'SUCCESS',
        triggerInfo: { content: 'Started by user demo', url: 'https://ci.example/job/other/3/' },
        startTime: 1797400000000,
        durationInMillis: 100000,
        gitBranchName: 'develop',
        gitCommitId: '111222333444',
        artifacts: [],
        foundFailureCauses: [],
      },
    ],
    'line-cd-1': [
      {
        buildNum: 12,
        state: 'FINISHED',
        result: 'SUCCESS',
        triggerInfo: { content: 'Started by user demo', url: 'https://cd.example/job/demo/12/' },
        startTime: 1797500000000,
        durationInMillis: 200000,
        gitBranchName: 'release_demo',
        gitCommitId: '555666777888',
        artifacts: [],
        foundFailureCauses: [],
      },
    ],
  };
  const buildParams = [
    { name: 'applyID', value: APPLY_ID, type: 'String', options: null, selectd: false },
    { name: 'branchName', value: 'master', type: 'String', options: null, selectd: false },
    { name: 'jobNumber', value: '7', type: 'String', options: null, selectd: false },
    { name: 'deployEnv', value: 'CI', type: 'String', options: null, selectd: false },
    { name: 'userName', value: '', type: 'String', options: null, selectd: false },
    { name: 'moduleName', value: 'demo-module', type: 'String', options: null, selectd: false },
    { name: 'sysChangeIds', value: '', type: 'String', options: null, selectd: false },
  ];

  async function fetchImpl(rawUrl, init) {
    const url = new URL(String(rawUrl));
    const path = url.pathname;
    calls.push({ path, searchParams: url.searchParams, init });
    if (path !== '/uam/api/auth/oidcExchange') {
      assert.equal(init?.headers?.authorization?.startsWith('Bearer '), false, '必须使用裸 Authorization 令牌');
    }

    if (path === '/odo/api/deploy/getdeploy') {
      const condition = JSON.parse(url.searchParams.get('condition'));
      if (!condition.applyStartTime || !condition.applyEndTime) {
        return jsonResponse({ code: 1, data: null, message: '申请日期不能为空', total: 0 });
      }
      return jsonResponse({ code: 0, data: [row], message: null, total: 1 });
    }
    if (path === '/scc/api/system/list') {
      return jsonResponse([
        { id: 'a8edc626273438c9ad47ddca084a5a9', code: 'WLT', name: '零售渠道电子中台' },
        { id: '6d8b9ea02019453d90179594aaf8d7b8', code: 'DOP', name: '交付运营平台' },
      ]);
    }
    if (path === '/odo/api/deploy/getDeployDetail') {
      return jsonResponse({ code: 0, data: detail, message: null, total: 0 });
    }
    if (path === `/odo/api/deploy/${APPLY_ID}/info`) {
      return jsonResponse({ code: 0, data: releaseContent, message: null, total: 0 });
    }
    if (path === '/odo/api/bizFlow/FDOP1701/flowData') {
      return jsonResponse({
        code: 0,
        data: {
          taskId: 'task-demo-1',
          data: { params: { moduleName: 'demo-module', sysChangeIds: '' } },
        },
        message: null,
        total: 0,
      });
    }
    if (path === '/odo/api/bizFlow/FDOP1701/start' && init?.method === 'POST') {
      return jsonResponse({ code: 0, data: 1, message: null, total: 0 });
    }
    if (path === '/odo/api/jenkins/pipeline/validateNumber') {
      return jsonResponse(
        withBuild
          ? { code: 0, data: { number: '7' }, message: null, total: 0 }
          : { code: 1, data: null, message: '未查询到对应的构建号', total: 0 },
      );
    }
    if (path === '/pmc/api/pipeline/2/pipeLine/list') {
      let list = pipelines;
      if (url.searchParams.get('subSystemId')) {
        list = list.filter((p) => p.subSystemId === url.searchParams.get('subSystemId'));
      }
      return jsonResponse({ code: 0, data: list, message: null, total: list.length });
    }
    if (path === '/pmc/api/pipeline/2/team/build/runs') {
      const teamId = url.searchParams.get('teamId') || '';
      if (!teamId) return jsonResponse({ status: 400, error: 'Bad Request', message: '分队 ID 不能为空' }, 400);
      let list = teamRuns.filter((item) => item.teamId === teamId);
      const env = url.searchParams.get('env') || '';
      if (env) list = list.filter((item) => item.pipelineType === env);
      const systemId = url.searchParams.get('systemId') || '';
      const subSystemId = url.searchParams.get('subSystemId') || '';
      if (subSystemId) list = list.filter((item) => item.subSystemId === subSystemId);
      if (systemId) list = list.filter((item) => item.subSystemId === 'sub-1');
      const result = url.searchParams.get('result') || '';
      if (result) list = list.filter((item) => item.result === result);
      const from = url.searchParams.get('startTimeFrom') || '';
      const to = url.searchParams.get('startTimeTo') || '';
      if (from) list = list.filter((item) => item.startTime >= from);
      if (to) list = list.filter((item) => item.startTime <= to);
      list = [...list].sort((a, b) => b.startTime.localeCompare(a.startTime) || b.buildNum - a.buildNum);
      const total = list.length;
      const page = Number(url.searchParams.get('page') || 1);
      const size = Number(url.searchParams.get('size') || 20);
      const slice = list.slice((page - 1) * size, page * size);
      return jsonResponse({ code: 0, data: slice, message: null, total });
    }
    if (path === '/pmc/api/pipeline/2/job/runs') {
      const lineId = url.searchParams.get('lineId');
      const start = Number(url.searchParams.get('start') || 0);
      const limit = Number(url.searchParams.get('limit') || 10);
      const list = (runsByLine[lineId] || []).slice(start, start + limit);
      return jsonResponse({ code: 0, data: list, message: null, total: 0 });
    }
    if (path === '/pmc/api/pipeline/info/getParams') {
      const lineId = url.searchParams.get('lineId');
      const num = String(url.searchParams.get('num'));
      if (lineId === 'line-ci-1' && num === '7') {
        return jsonResponse({ code: 0, data: buildParams, message: null, total: 0 });
      }
      return jsonResponse({ code: 0, data: [], message: null, total: 0 });
    }
    if (path === '/uam/api/auth/oidcExchange') {
      return jsonResponse({ code: 404, message: 'endpoint unsupported' }, 404);
    }
    if (path === '/uam/api/user/myProfile') {
      return jsonResponse({ loginCode: 'ex0001', name: '演示用户1', teams: [] });
    }
    return jsonResponse({ code: 1, message: `unexpected path ${path}` }, 404);
  }

  return { fetchImpl, calls, row, detail, releaseContent, pipelines, teamRuns };
}

function createService(stub) {
  return createWorkbenchService({
    config: {
      enabled: true,
      apiBaseUrl: 'http://127.0.0.1:5610',
      authMode: 'iam',
      requestTimeoutMs: 5000,
    },
    getIam: () => ({
      getSession: () => ({ signedIn: true, principal: { subject: 'ex0001' } }),
      getAccessToken: async () => 'demo-token',
    }),
    fetchImpl: stub.fetchImpl,
  });
}

test('CICD service: validates release time window, enriches release rows and normalizes release content', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());

  await assert.rejects(
    () => service.queryTestReleases({ applyStartTime: '', applyEndTime: '2026-12-10' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST && /applyStartTime/u.test(err.message),
  );
  await assert.rejects(
    () => service.queryTestReleases({ applyStartTime: '2026-12-10', applyEndTime: '2026-12-09' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST,
  );
  await assert.rejects(
    () => service.queryTestReleases({ applyStartTime: '2026-01-01', applyEndTime: '2026-12-31' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST && err.message.includes('90'),
  );

  const res = await service.queryTestReleases({
    applyStartTime: '2026-12-01',
    applyEndTime: '2026-12-10',
    deployEnv: 'U8',
    page: 1,
    size: 10,
  });
  assert.equal(res.ok, true);
  assert.equal(res.total, 1);
  assert.equal(res.items.length, 1);
  const item = res.items[0];
  assert.equal(item.applyId, APPLY_ID);
  assert.equal(item.subSystemCode, 'DEMO.demo-web');
  assert.equal(item.systemName, '演示系统');
  assert.equal(item.subSystemName, '演示系统.演示子系统');
  assert.equal(item.releaseTypeId, 'choose_package');
  assert.equal(item.releaseScheduleNo, 'R-DEMO-001');
  assert.equal(item.releaseContent.functionContents.length, 1);
  assert.equal(item.releaseContent.functionContents[0].systemChanges[0].code, 'CHG-1');

  const listCall = stub.calls.find((c) => c.path === '/odo/api/deploy/getdeploy');
  const condition = JSON.parse(listCall.searchParams.get('condition'));
  assert.equal(condition.applyStartTime, '2026-12-01');
  assert.equal(condition.applyEndTime, '2026-12-10');
  assert.equal(condition.deployEnv, 'U8');
  assert.equal('signName' in condition, false, '未显式传入的可选过滤字段不得臆造');

  // 上游 ResultDto code!=0 必须转换为可控错误
  const errorStub = createCicdFetchStub();
  const errorFetch = errorStub.fetchImpl;
  errorStub.fetchImpl = async (url, init) => {
    if (String(url).includes('/odo/api/deploy/getdeploy')) {
      return jsonResponse({ code: 1, data: null, message: '申请日期相差不能大于90天！', total: 0 });
    }
    return errorFetch(url, init);
  };
  const errorService = createService(errorStub);
  t.after(() => errorService.dispose());
  await assert.rejects(
    () => errorService.queryTestReleases({ applyStartTime: '2026-12-01', applyEndTime: '2026-12-10' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST && err.message.includes('90'),
  );
});

test('CICD service: reverse params merges FDOP1701 params with validateNumber/getParams build-side evidence', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());

  const detail = await service.getTestReleaseDetail({ applyId: APPLY_ID });
  assert.equal(detail.ok, true);
  assert.deepEqual(detail.flowParams, { moduleName: 'demo-module', sysChangeIds: '' });
  assert.equal(detail.flowTaskId, 'task-demo-1');
  assert.equal(detail.buildNum, '7');
  assert.equal(detail.buildLineId, 'line-ci-1');
  assert.equal(detail.buildParams.length, 7);
  assert.equal(detail.buildParams[0].name, 'applyID');
  assert.equal(detail.fallback.deployEnv, 'U8');
  assert.equal(detail.fallback.branch, 'release_demo');
  assert.equal(detail.fallback.module, 'demo-module');

  const reversed = await service.reverseTestReleaseParams({ applyId: APPLY_ID });
  assert.equal(reversed.ok, true);
  assert.deepEqual(reversed.params, { moduleName: 'demo-module', sysChangeIds: '' });
  assert.equal(reversed.buildNum, '7');
  assert.equal(reversed.buildParams.length, 7);
  assert.ok(reversed.fieldSources.params.includes('FDOP1701'));
  assert.ok(reversed.fieldSources.buildParams.includes('getParams'));

  const noBuildStub = createCicdFetchStub({ withBuild: false });
  const noBuildService = createService(noBuildStub);
  t.after(() => noBuildService.dispose());
  const noBuild = await noBuildService.reverseTestReleaseParams({ applyId: APPLY_ID });
  assert.equal(noBuild.buildNum, null);
  assert.deepEqual(noBuild.buildParams, []);
  assert.ok(noBuild.fieldSources.buildParams.includes('未返回构建号'));
  assert.equal(noBuildStub.calls.some((c) => c.path === '/pmc/api/pipeline/info/getParams'), false, '无构建号时不应继续查 getParams');
});

test('CICD service: CI uses team/build/runs by team with real paging and normalized ownership', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());

  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'ci', page: 1, size: 10 }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST && /teamId/u.test(err.message),
    'CI 必须按分队 teamId 查询',
  );
  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'ci', teamId: '10101', env: 'U8' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST,
  );
  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'ci', teamId: '10101', size: 101 }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST,
  );
  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'ci', teamId: '10101', startTimeFrom: '2026-12-22' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST && /YYYY-MM-DD HH:mm:ss/u.test(err.message),
  );
  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'ci', teamId: '10101', startTimeFrom: '2026-12-23 00:00:00', startTimeTo: '2026-12-22 00:00:00' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST,
  );

  const ci = await service.queryPipelineRecords({ kind: 'ci', teamId: '10101', page: 1, size: 10 });
  assert.equal(ci.ok, true);
  assert.equal(ci.total, 3);
  assert.equal(ci.page, 1);
  assert.equal(ci.size, 10);
  assert.deepEqual(ci.items.map((g) => g.key).sort(), ['DEMO.demo-web|CI', 'OTHER.svc|Feature-Build']);
  const demoCi = ci.items.find((g) => g.key === 'DEMO.demo-web|CI');
  assert.equal(demoCi.runs.length, 2);
  assert.equal(demoCi.latestRun.buildNum, 7);
  assert.equal(demoCi.latestRun.triggerInfo.url, 'https://ci.example/job/demo-web/7/');
  assert.deepEqual(demoCi.latestRun.artifacts, [], '方案 X：team/build/runs 不返回制品');
  assert.equal(demoCi.systemCode, 'DEMO');
  assert.deepEqual(ci.runs.map((r) => r.buildNum), [7, 6, 3], 'CI 扁平构建记录按构建时间倒序');
  assert.equal(ci.runs[0].teamId, '10101');
  assert.equal(ci.runs[0].lineId, 'line-ci-1');
  assert.equal(ci.runs[0].pipelineId, 'job-ci-1');
  assert.equal(ci.runs[0].pipelineName, 'demo-web', 'lineIp 派生 pipelineName');
  assert.equal(ci.runs[0].startTime, '2026-12-22 11:21:19');
  assert.ok(ci.runs[0].startTimeMs > ci.runs[1].startTimeMs);
  const teamCall = stub.calls.filter((c) => c.path === '/pmc/api/pipeline/2/team/build/runs').at(-1);
  assert.equal(teamCall.searchParams.get('teamId'), '10101');
  assert.equal(teamCall.searchParams.get('page'), '1');
  assert.equal(teamCall.searchParams.get('size'), '10');
  assert.equal(teamCall.searchParams.get('env'), null, '未显式传 env 时不应臆造白名单');

  const ciFeature = await service.queryPipelineRecords({ kind: 'ci', teamId: '10101', env: 'Feature-Build' });
  assert.equal(ciFeature.total, 1);
  assert.equal(ciFeature.items.length, 1);
  assert.equal(ciFeature.items[0].subSystemCode, 'OTHER.svc');

  const page2 = await service.queryPipelineRecords({ kind: 'ci', teamId: '10101', page: 2, size: 2 });
  assert.equal(page2.total, 3, 'total 为真实构建记录条数，不随分页变化');
  assert.deepEqual(page2.runs.map((r) => r.buildNum), [3]);
  assert.equal(page2.page, 2);
  assert.equal(page2.size, 2);

  const filtered = await service.queryPipelineRecords({
    kind: 'ci',
    teamId: '10101',
    systemId: 'sys-1',
    subSystemId: 'sub-1',
    startTimeFrom: '2026-12-22 00:00:00',
    startTimeTo: '2026-12-22 23:59:59',
    result: 'FAILURE',
  });
  assert.deepEqual(filtered.runs.map((r) => r.buildNum), [6]);

  const cd = await service.queryPipelineRecords({ kind: 'cd' });
  assert.deepEqual(cd.items.map((g) => g.key), ['DEMO.demo-web|U8']);
  assert.equal(cd.items[0].latestRun.buildNum, 12);
  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'cd', env: 'CI' }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST,
  );
  await assert.rejects(
    () => service.queryPipelineRecords({ kind: 'cd', limit: 100 }),
    (err) => err.code === ERROR_CODES.BAD_REQUEST,
  );
});

test('CICD HTTP routes expose release list/detail and CI/CD pipelines with header guard', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());
  const api = createWorkbenchHttpApi(service, {
    getConnection: () => ({ admit: () => ({ peer: { principal: { kind: 'owner' } } }) }),
  });
  const headers = { [WORKBENCH_REQUEST_HEADER]: '1' };

  const listRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases`,
    params: new URLSearchParams({ applyDateFrom: '2026-12-10', applyDateTo: '2026-12-10', projectId: '10101', page: '1', size: '20' }),
    headers,
  });
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.ok, true);
  assert.equal(listRes.body.items.length, 1);
  const condition = JSON.parse(stub.calls.find((c) => c.path === '/odo/api/deploy/getdeploy').searchParams.get('condition'));
  assert.equal(condition.applyStartTime, '2026-12-10');
  assert.equal(condition.applyEndTime, '2026-12-10');
  assert.equal(condition.projectId, '10101');

  const defaultWindowRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases`,
    headers,
  });
  assert.equal(defaultWindowRes.status, 200);
  const defaultCondition = JSON.parse(stub.calls.filter((c) => c.path === '/odo/api/deploy/getdeploy').at(-1).searchParams.get('condition'));
  const now = new Date();
  const dayText = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  assert.equal(defaultCondition.applyStartTime, dayText(yesterday));
  assert.equal(defaultCondition.applyEndTime, dayText(now));

  const systemsRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/systems`,
    params: new URLSearchParams({ search: 'WLT' }),
    headers,
  });
  assert.equal(systemsRes.status, 200);
  assert.equal(systemsRes.body.items.length, 2);
  assert.deepEqual(systemsRes.body.items[0], {
    id: 'a8edc626273438c9ad47ddca084a5a9',
    code: 'WLT',
    name: '零售渠道电子中台',
  });
  assert.equal(stub.calls.find((c) => c.path === '/scc/api/system/list').searchParams.get('search'), 'WLT');

  const detailRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases/${APPLY_ID}`,
    headers,
  });
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.body.buildNum, '7');
  assert.equal(detailRes.body.flowParams.moduleName, 'demo-module');

  const ciRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/ci/pipelines`,
    params: new URLSearchParams({ teamId: '10101', env: 'CI', page: '1', size: '5' }),
    headers,
  });
  assert.equal(ciRes.status, 200);
  assert.equal(ciRes.body.items.length, 1);
  assert.equal(ciRes.body.runs.length, 2);
  assert.equal(ciRes.body.total, 2);
  assert.equal(ciRes.body.page, 1);
  assert.equal(ciRes.body.size, 5);

  const ciNoTeam = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/ci/pipelines`,
    params: new URLSearchParams({ page: '1', size: '5' }),
    headers,
  });
  assert.equal(ciNoTeam.status, 400);

  const cdRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/cd/pipelines`,
    headers,
  });
  assert.equal(cdRes.status, 200);
  assert.equal(cdRes.body.items[0].pipelineType, 'U8');

  const noHeader = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases`,
    params: new URLSearchParams({ applyDateFrom: '2026-12-10', applyDateTo: '2026-12-10' }),
    headers: {},
  });
  assert.equal(noHeader.status, 403);

  const badMethod = await api.dispatch({
    method: 'POST',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/ci/pipelines`,
    headers,
  });
  assert.equal(badMethod.status, 405);

  const badWindow = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases`,
    params: new URLSearchParams({ applyDateFrom: '2025-01-01', applyDateTo: '2026-12-10' }),
    headers,
  });
  assert.equal(badWindow.status, 400);
});

test('CICD step 2: queryPipelineRunExtras calls job/runs once with contract params only', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());
  const api = createWorkbenchHttpApi(service, {
    getConnection: () => ({ admit: () => ({ peer: { principal: { kind: 'owner' } } }) }),
  });
  const headers = { [WORKBENCH_REQUEST_HEADER]: '1' };

  const res = await service.queryPipelineRunExtras({ lineId: 'line-ci-1', start: 0, limit: 20 });
  assert.equal(res.ok, true);
  assert.equal(res.lineId, 'line-ci-1');
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].buildNum, 7);
  assert.equal(res.items[0].triggerInfo.content, 'Started by user demo');
  assert.equal(res.items[0].gitBranchName, 'master');
  assert.equal(res.items[0].gitCommitId, 'abc123def456');
  assert.equal(res.items[0].artifacts[0].downlodaPath, 'devops/demo/artifact.zip');
  assert.deepEqual(res.items[1].artifacts, []);
  const runCalls = stub.calls.filter((c) => c.path === '/pmc/api/pipeline/2/job/runs');
  assert.equal(runCalls.length, 1, '第二步按 lineId 只调用一次 job/runs，不重复请求');
  const runCall = runCalls[0];
  assert.deepEqual([...runCall.searchParams.keys()].sort(), ['limit', 'lineId', 'start'],
    '仅传后端已支持的 lineId/start/limit，不臆造入参');
  assert.equal(runCall.searchParams.get('lineId'), 'line-ci-1');
  assert.equal(runCall.searchParams.get('start'), '0');
  assert.equal(runCall.searchParams.get('limit'), '20');
  assert.equal(stub.calls.some((c) => c.path === '/pmc/api/pipeline/2/team/build/runs'), false, '第二步不重复调用主列表接口');

  await assert.rejects(() => service.queryPipelineRunExtras({}), /lineId/);
  await assert.rejects(() => service.queryPipelineRunExtras({ lineId: 'line-ci-1', limit: 51 }), /limit/);

  const routeRes = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/ci/runs`,
    params: new URLSearchParams({ lineId: 'line-ci-1', start: '0', limit: '10' }),
    headers,
  });
  assert.equal(routeRes.status, 200);
  assert.equal(routeRes.body.ok, true);
  assert.equal(routeRes.body.items[0].triggerInfo.content, 'Started by user demo');
  assert.equal(routeRes.body.items[0].artifacts[0].name, 'artifact.zip');

  const missingLine = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/ci/runs`,
    headers,
  });
  assert.equal(missingLine.status, 400);

  const noHeader = await api.dispatch({
    method: 'GET',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/ci/runs`,
    params: new URLSearchParams({ lineId: 'line-ci-1' }),
  });
  assert.equal(noHeader.status, 403);

  const defaultRes = await service.queryPipelineRunExtras({ lineId: 'line-ci-1' });
  assert.equal(defaultRes.ok, true);
  assert.equal(stub.calls.filter((c) => c.path === '/pmc/api/pipeline/2/job/runs').at(-1).searchParams.get('limit'), '10',
    '第二步默认 limit=10');
});

test('CICD submit: posts FDOP1701/start with assembled release payload and validates required fields', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());
  const api = createWorkbenchHttpApi(service, {
    getConnection: () => ({ admit: () => ({ peer: { principal: { kind: 'owner' } } }) }),
  });
  const headers = { [WORKBENCH_REQUEST_HEADER]: '1' };
  const payload = {
    deploy: { deployEnv: 'U8', deployType: '02', codeSub: 'release_20270108', codeBase: 'osc/demo' },
    releaseTypeId: 'choose_package',
    params: { moduleName: 'demo-module' },
  };

  const res = await service.submitTestRelease({ payload });
  assert.equal(res.ok, true);
  assert.equal(res.data, 1);
  const call = stub.calls.filter((c) => c.path === '/odo/api/bizFlow/FDOP1701/start').at(-1);
  assert.equal(call.init.method, 'POST');
  assert.equal(JSON.parse(call.init.body).deploy.deployEnv, 'U8');
  assert.equal(JSON.parse(call.init.body).params.moduleName, 'demo-module');

  const routeRes = await api.dispatch({
    method: 'POST',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases/submit`,
    rawBody: JSON.stringify(payload),
    headers,
  });
  assert.equal(routeRes.status, 200);
  assert.equal(routeRes.body.ok, true);
  assert.equal(routeRes.body.data, 1);

  const noHeader = await api.dispatch({
    method: 'POST',
    pathname: `${WORKBENCH_API_PREFIX}/cicd/test-releases/submit`,
    rawBody: JSON.stringify(payload),
  });
  assert.equal(noHeader.status, 403);
  await assert.rejects(() => service.submitTestRelease({ payload: { deploy: {} } }), /deploy\.deployEnv/);
  await assert.rejects(() => service.submitTestRelease({}), /deploy/);
});

test('CICD tools: registered read-only names, JSON output, and safe failure envelope', async (t) => {
  const stub = createCicdFetchStub();
  const service = createService(stub);
  t.after(() => service.dispose());

  assert.deepEqual(WORKBENCH_TOOLS.slice(-4), [
    'forge_workbench_test_release_query',
    'forge_workbench_release_reverse_params',
    'forge_workbench_ci_pipeline_records',
    'forge_workbench_cd_pipeline_records',
  ]);
  const tools = buildWorkbenchTools(service);
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  for (const name of WORKBENCH_TOOLS.slice(-4)) {
    const tool = byName.get(name);
    assert.ok(tool, `missing tool ${name}`);
    assert.equal(tool.parameters.additionalProperties, false);
    assert.equal(typeof tool.execute, 'function');
  }

  const parse = (out) => JSON.parse(out.content[0].text);
  const queryOut = parse(await byName.get('forge_workbench_test_release_query').execute({
    applyStartTime: '2026-12-01',
    applyEndTime: '2026-12-10',
  }));
  assert.equal(queryOut.ok, true);
  assert.equal(queryOut.items[0].releaseScheduleNo, 'R-DEMO-001');
  assert.equal('releaseContent' in queryOut.items[0], false, '列表工具不返回发布内容全文');

  const reverseOut = parse(await byName.get('forge_workbench_release_reverse_params').execute({ applyId: APPLY_ID }));
  assert.equal(reverseOut.ok, true);
  assert.equal(reverseOut.buildParams.length, 7);

  const ciOut = parse(await byName.get('forge_workbench_ci_pipeline_records').execute({ teamId: '10101', env: 'CI' }));
  assert.equal(ciOut.ok, true);
  assert.equal(ciOut.total, 2);
  assert.equal(ciOut.runs[0].buildNum, 7);
  assert.equal(ciOut.items[0].latestRun.buildNum, 7);
  const ciMissingTeam = parse(await byName.get('forge_workbench_ci_pipeline_records').execute({ env: 'CI' }));
  assert.equal(ciMissingTeam.ok, false);
  assert.equal(ciMissingTeam.code, ERROR_CODES.BAD_REQUEST);

  const cdOut = parse(await byName.get('forge_workbench_cd_pipeline_records').execute({}));
  assert.equal(cdOut.ok, true);
  assert.equal(cdOut.items[0].latestRun.buildNum, 12);

  const failureOut = parse(await byName.get('forge_workbench_test_release_query').execute({}));
  assert.equal(failureOut.ok, false);
  assert.equal(failureOut.code, ERROR_CODES.BAD_REQUEST);
});

test('CICD runtime HAR format: team/build/runs string startTime sorts by time across pipelines', async (t) => {
  const calls = [];
  const fetchImpl = async (rawUrl) => {
    const url = new URL(String(rawUrl));
    calls.push({ path: url.pathname, params: url.searchParams });
    if (url.pathname === '/pmc/api/pipeline/2/team/build/runs') {
      return jsonResponse({
        code: 0,
        total: 2,
        data: [
          {
            buildNum: 9,
            state: 'FINISHED',
            result: 'SUCCESS',
            startTime: '2026-12-22 11:06:25',
            durationInMillis: 1000,
            artifacts: [],
            lineId: 'line-1',
            pipelineId: 'job-1',
            lineIp: 'http://j2.jenkins.example/job/DEMO/job/CI/job/DEMO.demo-web',
            subSystemCode: 'DEMO.demo-web',
            systemCode: 'DEMO',
            subSystemId: 'sub-1',
            pipelineType: 'CI',
            teamId: '10101',
          },
          {
            buildNum: 1,
            state: 'FINISHED',
            result: 'SUCCESS',
            startTime: '2026-12-22 11:21:19',
            durationInMillis: 1000,
            artifacts: [],
            lineId: 'line-2',
            pipelineId: 'job-2',
            lineIp: 'http://j2.jenkins.example/job/DEMO/job/CI/job/DEMO.other-web',
            subSystemCode: 'DEMO.other-web',
            systemCode: 'DEMO',
            subSystemId: 'sub-2',
            pipelineType: 'CI',
            teamId: '10101',
          },
        ],
      });
    }
    return jsonResponse({ code: 0, data: [], message: null, total: 0 });
  };
  const service = createService({ fetchImpl });
  t.after(() => service.dispose());

  const res = await service.queryPipelineRecords({ kind: 'ci', teamId: '10101', page: 1, size: 10 });
  const teamCall = calls.find((c) => c.path === '/pmc/api/pipeline/2/team/build/runs');
  assert.ok(teamCall, 'CI 应调用 team/build/runs');
  assert.equal(teamCall.params.get('teamId'), '10101');
  assert.equal(calls.some((c) => c.path === '/pmc/api/pipeline/2/pipeLine/list'), false, 'CI 不应再走 pipeLine/list');
  assert.equal(calls.some((c) => c.path === '/pmc/api/pipeline/2/job/runs'), false, 'CI 不应再逐线调 job/runs');
  assert.deepEqual(res.runs.map((r) => r.buildNum), [1, 9], '字符串 startTime 应按构建时间倒序，而非构建号倒序');
  assert.equal(res.runs[0].startTime, '2026-12-22 11:21:19');
  assert.equal(res.runs[0].pipelineName, 'DEMO.other-web');
  assert.ok(res.runs[0].startTimeMs > res.runs[1].startTimeMs);
});
