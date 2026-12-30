// Client-side Paid Media Attribution & 6-Month Cash Payback Engine.
// Matches paid-attribution-auditor logic with zero external libraries.

export function evaluatePaidChannels(params) {
  const {
    targetCac = 180,
    maxPaybackMonths = 6,
    initialMrr = 49,
    monthlyRenewalRate = 0.72,
    upgradeAttachRate = 0.32,
    avgUpgradeCash = 89,
    unattributedPct = 14,
    channels = [],
  } = params;

  const evaluated = channels.map((ch) => {
    const spend = Math.max(0, Number(ch.spend) || 0);
    const consoleConv = Math.max(0, Number(ch.consoleConv) || 0);
    const overcount = Math.max(0.5, Number(ch.overcount) || 1);
    const payingCustomers = ch.isOrganic
      ? Math.max(0, Math.round(Number(ch.payingCustomers) || 0))
      : Math.max(0, Math.round(consoleConv / overcount));
    const consoleCpa = consoleConv > 0 ? spend / consoleConv : null;
    const trueCac = spend > 0 && payingCustomers > 0 ? spend / payingCustomers : null;

    // 6-month cumulative collected cash per paying customer (month 1 = initial MRR)
    const curve = [];
    let cumCashPerCust = 0;
    let activeFrac = 1.0;
    for (let m = 1; m <= 6; m++) {
      if (m === 1) {
        cumCashPerCust += initialMrr;
      } else {
        activeFrac *= monthlyRenewalRate;
        const renewalCash = initialMrr * activeFrac;
        const upgradeCash = m === 2 ? avgUpgradeCash * upgradeAttachRate : m === 4 ? avgUpgradeCash * upgradeAttachRate * 0.45 : 0;
        cumCashPerCust += renewalCash + upgradeCash;
      }
      curve.push({
        month: m,
        cashPerCustomer: Number(cumCashPerCust.toFixed(2)),
        totalNetCash: Number((cumCashPerCust * payingCustomers).toFixed(2)),
      });
    }

    const sixMonthCashPerCust = curve[5].cashPerCustomer;
    const netCash = sixMonthCashPerCust * payingCustomers;
    const ltvToCac = spend > 0 ? netCash / spend : null;
    const paybackMonths = trueCac !== null && initialMrr > 0 ? trueCac / initialMrr : null;

    let action = 'HOLD';
    let rationale = 'Mid-band unit economics; improve landing page or tracking before scaling.';
    if (ch.isOrganic) {
      action = 'BASELINE';
      rationale = 'Zero-spend organic benchmark shown beside brand and non-brand search.';
    } else if (spend > targetCac * 2 && payingCustomers === 0) {
      action = 'CUT';
      rationale = `Spent $${spend.toFixed(0)} with 0 verified paying customers.`;
    } else if (payingCustomers < 5) {
      action = 'HOLD';
      rationale = `Sample too small (${payingCustomers} < 5 paying customers).`;
    } else if (trueCac > targetCac * 1.25 || (paybackMonths !== null && paybackMonths > maxPaybackMonths * 1.5)) {
      action = 'CUT';
      rationale = `True CAC $${trueCac.toFixed(2)} exceeds 1.25x target ($${(targetCac * 1.25).toFixed(0)}).`;
    } else if (trueCac <= targetCac && paybackMonths !== null && paybackMonths <= maxPaybackMonths && ltvToCac >= 1.5) {
      action = 'SCALE';
      rationale = `True CAC $${trueCac.toFixed(2)} <= $${targetCac.toFixed(0)}, 6-mo LTV:CAC ${ltvToCac.toFixed(2)}x >= 1.50x.`;
    }

    return {
      id: ch.id,
      label: ch.label,
      isOrganic: Boolean(ch.isOrganic),
      spend: Number(spend.toFixed(2)),
      consoleConv,
      overcount: ch.isOrganic ? null : Number(overcount.toFixed(2)),
      payingCustomers,
      consoleCpa: consoleCpa !== null ? Number(consoleCpa.toFixed(2)) : null,
      trueCac: trueCac !== null ? Number(trueCac.toFixed(2)) : null,
      netCash6Mo: Number(netCash.toFixed(2)),
      sixMonthLtvPerCustomer: Number(sixMonthCashPerCust.toFixed(2)),
      ltvToCac: ltvToCac !== null ? Number(ltvToCac.toFixed(2)) : null,
      paybackMonths: paybackMonths !== null ? Number(paybackMonths.toFixed(1)) : null,
      curve,
      action,
      rationale,
    };
  });

  const paid = evaluated.filter((c) => !c.isOrganic);
  const totalSpend = paid.reduce((s, c) => s + c.spend, 0);
  const totalPaidCust = paid.reduce((s, c) => s + c.payingCustomers, 0);
  const totalNetCash = paid.reduce((s, c) => s + c.netCash6Mo, 0);
  const blendedCac = totalPaidCust > 0 ? totalSpend / totalPaidCust : null;

  return {
    channels: evaluated,
    totals: {
      totalSpend: Number(totalSpend.toFixed(2)),
      totalPaidCustomers: totalPaidCust,
      totalNetCash6Mo: Number(totalNetCash.toFixed(2)),
      blendedPaidCac: blendedCac !== null ? Number(blendedCac.toFixed(2)) : null,
      blendedLtvToCac: totalSpend > 0 ? Number((totalNetCash / totalSpend).toFixed(2)) : null,
      unattributedPct,
    },
  };
}

export function parseSpendCsv(csvText) {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
  if (lines.length < 2) return null;
  const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idxCh = headers.indexOf('channel');
  const idxSpend = headers.indexOf('spend_usd');
  const idxConv = headers.indexOf('ad_console_conversions');
  if (idxCh === -1 || idxSpend === -1 || idxConv === -1) return null;

  const grouped = {};
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const ch = (cols[idxCh] || '').toLowerCase();
    if (!ch) continue;
    if (!grouped[ch]) grouped[ch] = { spend: 0, consoleConv: 0 };
    grouped[ch].spend += Number((cols[idxSpend] || '0').replace(/[$,]/g, '')) || 0;
    grouped[ch].consoleConv += Number(cols[idxConv] || '0') || 0;
  }
  return grouped;
}
