// Pure ES module for weighted partner scoring, SLA checks, and US-to-Global meeting overlap.

export const CRITERIA = [
  { key: 'strategic_fit', label: 'Strategic Fit', defaultWeight: 0.30 },
  { key: 'technical_leverage', label: 'Technical Leverage', defaultWeight: 0.25 },
  { key: 'distribution_reach', label: 'Distribution Reach', defaultWeight: 0.20 },
  { key: 'execution_readiness', label: 'Execution Readiness', defaultWeight: 0.15 },
  { key: 'signal_quality', label: 'Signal Quality', defaultWeight: 0.10 },
];

export const OWNER_ROUTING = {
  cloud_infra: 'Engineering',
  model_lab: 'Engineering',
  dev_tooling: 'Engineering',
  hardware: 'Engineering',
  product_integration: 'Product',
  enterprise_design_partner: 'Enterprise / GTM',
  community_creator: 'DevRel / Community',
  agency_pitch: 'Self-Serve / Decline',
  vendor_sales: 'Self-Serve / Decline',
};

export function scorePartner(scores, weights) {
  const totalWeight = CRITERIA.reduce((s, c) => s + (Number(weights[c.key]) || 0), 0);
  if (totalWeight <= 0) return 0;
  let total = 0;
  for (const c of CRITERIA) {
    const val = Math.min(5, Math.max(0, Number(scores[c.key]) || 0));
    const normW = (Number(weights[c.key]) || 0) / totalWeight;
    total += (val / 5) * normW * 100;
  }
  return Number(total.toFixed(1));
}

export function tierForScore(score) {
  if (score >= 80) return 'P0';
  if (score >= 65) return 'P1';
  if (score >= 45) return 'P2';
  return 'P3';
}

export function routeOwner(partnerType, tier) {
  if (tier === 'P3') return 'Self-Serve / Decline';
  return OWNER_ROUTING[partnerType] || 'Enterprise / GTM';
}

export function computeTimezoneGrid(usOffset, partnerOffset) {
  const diff = partnerOffset - usOffset;
  const hours = [];
  for (let usH = 0; usH < 24; usH++) {
    const rawPartner = usH + diff;
    const pH = ((rawPartner % 24) + 24) % 24;
    const dayShift = rawPartner >= 24 ? '+1d' : rawPartner < 0 ? '-1d' : '0d';
    const usPref = usH >= 9 && usH < 18;
    const usFlex = usH >= 8 && usH < 20;
    const pPref = pH >= 9 && pH < 18;
    const pFlex = pH >= 8 && pH < 20;
    const state =
      usPref && pPref ? 'preferred' : usFlex && pFlex ? 'flexible' : 'off';
    hours.push({
      usHour: usH,
      partnerHour: pH,
      dayShift,
      usLabel: `${String(usH).padStart(2, '0')}:00`,
      partnerLabel: `${String(pH).padStart(2, '0')}:00`,
      state,
    });
  }
  const preferredHours = hours.filter((h) => h.state === 'preferred');
  const flexibleHours = hours.filter((h) => h.state === 'flexible' || h.state === 'preferred');
  return {
    diffHours: diff,
    hours,
    preferredCount: preferredHours.length,
    flexibleCount: flexibleHours.length,
    bestSummary: formatBestWindow(preferredHours, flexibleHours, usOffset, partnerOffset),
  };
}

function fmtOffset(off) {
  const sign = off >= 0 ? '+' : '-';
  return `UTC${sign}${Math.abs(off)}`;
}

function formatBestWindow(pref, flex, usOff, pOff) {
  const src = pref.length ? pref : flex;
  if (!src.length) return 'No 08:00-20:00 overlap (use async brief + shoulder slot)';
  const first = src[0];
  const last = src[src.length - 1];
  const tag = pref.length ? 'Preferred' : 'Flexible';
  return `${tag}: ${first.usLabel}-${String((last.usHour + 1) % 24).padStart(2, '0')}:00 (${fmtOffset(usOff)}) = ${first.partnerLabel}-${String((last.partnerHour + 1) % 24).padStart(2, '0')}:00 (${fmtOffset(pOff)}, ${first.dayShift})`;
}

export function buildPartnerBriefMarkdown(partner, score, tier, owner, overlapSummary, asOf) {
  return [
    `# Partner Brief: ${partner.organization}`,
    `- Prepared: ${asOf} | Tier: ${tier} (${score.toFixed(1)}/100) | Owner: ${owner}`,
    `- Contact: ${partner.contact_name} | Region: ${partner.region}`,
    `- Status: ${partner.status} | Summary: ${partner.summary}`,
    `- Ask: ${partner.ask}`,
    `- Live Meeting Window: ${overlapSummary}`,
    `- Recommended Next Step: ${partner.next_step}`,
  ].join('\n');
}
