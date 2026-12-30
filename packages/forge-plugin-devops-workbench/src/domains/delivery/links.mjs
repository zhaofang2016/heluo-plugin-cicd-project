/**
 * 交付（CICD）域 DOP-CDS 外链构造器（经 url-safety 校验，绝不附带凭据）。
 */

/**
 * @param {(path: string) => string} join
 */
export function buildDeliveryLinks(join) {
  return Object.freeze({
    deliveryDeployUrl(groupId) {
      const cleanId = String(groupId ?? '').trim();
      if (!cleanId) return join('/cds');
      return join(`/cds/deploy/${encodeURIComponent(cleanId)}`);
    },
  });
}
