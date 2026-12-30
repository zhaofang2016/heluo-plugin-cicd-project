/**
 * 交付（CICD）域同源 HTTP 路由表：
 *   - GET /delivery/cd/options
 *   - GET /delivery/cd/subsystems
 *   - GET /delivery/cd/groups
 *   - GET /delivery/cd/groups/:groupId/detail
 *   - GET /delivery/cd/job-log
 */

/**
 * 声明交付域路由。
 *
 * @param {ReturnType<import('./service.mjs').createDeliveryDomain>} service
 * @param {{ toIntOrDefault: Function }} helpers
 */
export function createDeliveryRoutes(service, { toIntOrDefault }) {
  return [
    {
      path: '/delivery/cd/options',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        const refresh = params?.get('refresh') === '1' || params?.get('refresh') === 'true';
        return service.getDeliveryOptions({ refresh });
      },
    },
    {
      path: '/delivery/cd/subsystems',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.getDeliverySubSystems({
          systemId: params?.get('systemId') || '',
        });
      },
    },
    {
      path: '/delivery/cd/groups',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.getDeliveryGroups({
          pageNum: toIntOrDefault(params?.get('pageNum'), 1, 1, 100000),
          pageSize: toIntOrDefault(params?.get('pageSize'), 15, 1, 100),
          systemId: params?.get('systemId') || '',
          subSystemId: params?.get('subSystemId') || '',
          envGroupName: params?.get('envGroupName') || '',
          stateFilter: params?.get('stateFilter') || 'all',
        });
      },
    },
    {
      path: '/delivery/cd/groups/:groupId/detail',
      methods: ['GET'],
      allow: 'GET',
      async handler({ pathParams, params }) {
        return service.getDeliveryGroupDetail({
          groupId: pathParams?.groupId || '',
          groupRequestId: params?.get('groupRequestId') || '',
          deployType: params?.get('deployType') || '',
        });
      },
    },
    {
      path: '/delivery/cd/job-log',
      methods: ['GET'],
      allow: 'GET',
      async handler({ params }) {
        return service.getDeliveryJobLog({
          lineId: params?.get('lineId') || '',
          num: params?.get('num') || '',
        });
      },
    },
  ];
}
