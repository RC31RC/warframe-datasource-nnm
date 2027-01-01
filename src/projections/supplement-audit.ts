/** 只在规则生效时记录证据和退出条件，留在采集日志中，不复制进业务 JSON。 */
export function reportSupplement(target: string, evidence: string, retireWhen: string): void {
  console.info(JSON.stringify({ event: "verified_supplement", target, evidence, retireWhen }));
}
