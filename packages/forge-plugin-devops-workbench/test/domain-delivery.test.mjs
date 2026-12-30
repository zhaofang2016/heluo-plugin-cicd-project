import assert from 'node:assert/strict';
import test from 'node:test';

import { createDeliveryDomain } from '../src/domains/delivery/service.mjs';

function createFakeRuntime(requestHandler) {
  const configListeners = [];
  const disposeListeners = [];
  return {
    endpointKind: 'enterprise',
    isLoopbackEndpoint: false,
    portalLinks: {
      deliveryDeployUrl: (id) => `https://dop.corp.example/cds/deploy/${encodeURIComponent(String(id))}`,
    },
    dopClient: {
      requestDop: requestHandler,
    },
    assertActive() {},
    async resolveAuthSession() {
      return { sessionKey: 'sess-demo-1' };
    },
    trackController() {
      const controller = new AbortController();
      return { controller, release() {} };
    },
    onConfigChange(fn) {
      configListeners.push(fn);
    },
    onDispose(fn) {
      disposeListeners.push(fn);
    },
    _triggerConfigChange() {
      for (const fn of configListeners) fn();
    },
  };
}

test('delivery domain: options, subsystems, paginated groups and stateFilter mapping', async () => {
  const calls = [];
  const runtime = createFakeRuntime(async ({ path, query }) => {
    calls.push({ path, query });
    if (path === '/cds/api/cicd/parentEnv/list') {
      return [{ envGroupName: 'SIT' }, { envGroupName: 'U8' }];
    }
    if (path === '/cds/api/deploy/state/options') {
      return {
        systemList: [
          { id: 'sys-1', code: 'S12', name: '示例业务系统' },
        ],
      };
    }
    if (path === '/cds/api/system/subSystem/code/all') {
      return [{ id: 'sub-1', systemId: 'sys-1', code: 'S12.core', name: '核心服务', deployType: '0' }];
    }
    if (path === '/cds/api/deployEnvGroup/queryEnvGroupRequest') {
      return {
        items: [
          {
            id: 'grp-1',
            systemId: 'sys-1',
            system: { id: 'sys-1', code: 'S12', name: '示例业务系统' },
            subSystemId: 'sub-1',
            subSystem: { id: 'sub-1', code: 'S12.core', name: '核心服务', deployType: '0' },
            envGroupName: 'SIT',
            pipelineState: { code: 'deploying', name: '部署中' },
            approvalState: { code: 'jenkins-auto-deploy', name: '自动触发' },
            packageUrl: 'https://dop.corp.example/artifactory/S12/app-1.0.0.zip',
            onlineDate: '2026-12-30 00:00:00',
            createDate: '2026-12-30 09:00:00',
          },
        ],
        pageNum: 2,
        pageSize: 15,
        totalItems: 32,
        totalPages: 3,
      };
    }
    throw new Error(`unexpected path: ${path}`);
  });

  const svc = createDeliveryDomain({ runtime });
  const opts = await svc.getDeliveryOptions();
  assert.equal(opts.ok, true);
  assert.deepEqual(opts.parentEnvs, ['SIT', 'U8']);
  assert.equal(opts.systems.length, 1);
  assert.equal(opts.systems[0].code, 'S12');

  const subs = await svc.getDeliverySubSystems({ systemId: 'sys-1' });
  assert.equal(subs.items.length, 1);
  assert.equal(subs.items[0].deployType, '0');

  const list = await svc.getDeliveryGroups({
    pageNum: 2,
    pageSize: 15,
    systemId: 'sys-1',
    stateFilter: 'running',
  });
  assert.equal(list.totalItems, 32);
  assert.equal(list.totalPages, 3);
  assert.equal(list.items[0].deployType, '0');
  assert.equal(list.items[0].portalUrl, 'https://dop.corp.example/cds/deploy/grp-1');

  const groupCall = calls.find((c) => c.path === '/cds/api/deployEnvGroup/queryEnvGroupRequest');
  assert.equal(groupCall.query.pipelineStateId, 'deploying');
  assert.equal(groupCall.query.pageNum, 2);
});

test('delivery domain: detail prefers non-zero server buildNum and fetches container params + job log', async () => {
  const calls = [];
  const runtime = createFakeRuntime(async ({ path, query }) => {
    calls.push({ path, query });
    if (path === '/cds/api/deployEnvGroup/queryRequest/grp-1/id') {
      return [
        {
          id: 'req-1',
          env: 'SIT',
          pipelineId: 'line-99',
          pipelineBuildNumber: 0,
          pipelineState: { code: 'success', name: '部署成功' },
        },
      ];
    }
    if (path === '/cds/api/deploy/queryLog') {
      return {
        groupServerLogs: [
          {
            group: '1',
            serverLogs: [
              { id: 'srv-1', serverIp: '', deployStatus: 1, pipelineId: 'line-99', buildNum: 42 },
            ],
          },
        ],
      };
    }
    if (path === '/cds/api/pipeline/job/runs/nodes2') {
      return [{ id: 'n1', displayName: '滚动发布', result: 'SUCCESS', state: 'FINISHED' }];
    }
    if (path === '/cds/api/pipeline/info/getParams') {
      return {
        cluster: 'k8s-sit-01',
        namespace: 'demo-ns',
        deployment_name: 'demo-svc',
        configmap_name: 'demo-cm',
      };
    }
    if (path === '/cds/api/pipeline/getJobJenkinsLogHtml2') {
      return { consoleLog: '<pre>Deploy succeeded</pre>' };
    }
    throw new Error(`unexpected path: ${path}`);
  });

  const svc = createDeliveryDomain({ runtime });
  const detail = await svc.getDeliveryGroupDetail({ groupId: 'grp-1', deployType: '0' });
  assert.equal(detail.ok, true);
  assert.equal(detail.pipelineNodes['line-99|42'][0].name, '滚动发布');
  assert.deepEqual(detail.pipelineParams['line-99|42'], {
    cluster: 'k8s-sit-01',
    namespace: 'demo-ns',
    deployment_name: 'demo-svc',
    configmap_name: 'demo-cm',
  });

  const nodesCall = calls.find((c) => c.path === '/cds/api/pipeline/job/runs/nodes2');
  assert.equal(nodesCall.query.runId, '42');

  const logRes = await svc.getDeliveryJobLog({ lineId: 'line-99', num: '42' });
  assert.equal(logRes.consoleLog, '<pre>Deploy succeeded</pre>');
});
