// Renders a 1200x630 OpenGraph / X / LinkedIn Share Card onto HTML5 <canvas>
// Strictly Dual-Mode Obsidian + Cobalt (#2563EB) + Emerald (#10B981). ZERO orange.

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrapText(ctx, text, maxWidth, maxLines = 3) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (words.length && lines.length === maxLines) {
    const joined = lines.join(' ');
    if (joined.length < String(text).trim().length) {
      lines[maxLines - 1] = lines[maxLines - 1].replace(/[.,;:]?\s*\S*$/, '') + '...';
    }
  }
  return lines;
}

export function renderShareCard(canvas, audit, installSlug) {
  const ctx = canvas.getContext('2d');
  const W = 1200;
  const H = 630;
  canvas.width = W;
  canvas.height = H;

  // Base obsidian canvas
  ctx.fillStyle = '#09090B';
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= W; gx += 48) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = 0; gy <= H; gy += 48) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }

  // Soft cobalt + emerald ambient gradients (zero orange)
  const g1 = ctx.createRadialGradient(180, 90, 20, 180, 90, 480);
  g1.addColorStop(0, 'rgba(37, 99, 235, 0.24)');
  g1.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = g1;
  ctx.fillRect(0, 0, W, H);

  const g2 = ctx.createRadialGradient(1040, 540, 20, 1040, 540, 460);
  g2.addColorStop(0, 'rgba(16, 185, 129, 0.18)');
  g2.addColorStop(1, 'rgba(9, 9, 11, 0)');
  ctx.fillStyle = g2;
  ctx.fillRect(0, 0, W, H);

  // Outer card frame
  roundRect(ctx, 40, 40, W - 80, H - 80, 24);
  ctx.fillStyle = '#111318';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Top cobalt-to-emerald accent hairline
  const barGrad = ctx.createLinearGradient(64, 40, W - 64, 40);
  barGrad.addColorStop(0, '#2563EB');
  barGrad.addColorStop(1, '#10B981');
  ctx.fillStyle = barGrad;
  ctx.fillRect(64, 40, W - 128, 4);

  // Brand mark pill (left)
  roundRect(ctx, 80, 82, 226, 40, 20);
  ctx.fillStyle = 'rgba(37, 99, 235, 0.16)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(59, 130, 246, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = '#93C5FD';
  ctx.font = '600 16px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('HERMES AGENT SKILL', 102, 108);

  // Status verdict pill (right)
  const isSafe = audit.verdict === 'SAFE';
  const isCaution = audit.verdict === 'CAUTION';
  const pillFill = isSafe
    ? 'rgba(16, 185, 129, 0.16)'
    : isCaution
      ? 'rgba(59, 130, 246, 0.18)'
      : 'rgba(225, 29, 72, 0.20)';
  const pillBorder = isSafe ? 'rgba(16, 185, 129, 0.55)' : isCaution ? 'rgba(59, 130, 246, 0.55)' : 'rgba(225, 29, 72, 0.65)';
  const pillText = isSafe ? '#6EE7B7' : isCaution ? '#93C5FD' : '#FDA4AF';
  const lintCount = audit.lintFindings.length;
  const statusLabel = isSafe
    ? `VERIFIED SAFE  ·  ${lintCount} LINT ${lintCount === 1 ? 'WARN' : 'WARNS'}`
    : `${audit.verdict}  ·  ${audit.securityFindings.length} SEC  ·  ${lintCount} LINT`;

  ctx.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
  const pillW = Math.max(250, ctx.measureText(statusLabel).width + 44);
  roundRect(ctx, W - 80 - pillW, 82, pillW, 40, 20);
  ctx.fillStyle = pillFill;
  ctx.fill();
  ctx.strokeStyle = pillBorder;
  ctx.stroke();
  ctx.fillStyle = pillText;
  ctx.fillText(statusLabel, W - 80 - pillW + 22, 107);

  // Title
  ctx.fillStyle = '#F3F4F6';
  ctx.font = '700 58px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  const titleLines = wrapText(ctx, audit.meta.name, W - 180, 1);
  ctx.fillText(titleLines[0] || 'untitled-skill', 80, 212);

  // Description
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '400 28px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  const descLines = wrapText(ctx, audit.meta.description, W - 180, 2);
  descLines.forEach((line, idx) => {
    ctx.fillText(line, 80, 274 + idx * 40);
  });

  // Tags row
  let tx = 80;
  const ty = 368;
  ctx.font = '500 16px "JetBrains Mono", ui-monospace, monospace';
  for (const tag of (audit.meta.tags || []).slice(0, 5)) {
    const label = `#${tag}`;
    const tw = ctx.measureText(label).width + 26;
    if (tx + tw > W - 80) break;
    roundRect(ctx, tx, ty, tw, 34, 8);
    ctx.fillStyle = '#181C24';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.stroke();
    ctx.fillStyle = '#94A3B8';
    ctx.fillText(label, tx + 13, ty + 22);
    tx += tw + 10;
  }

  // Metadata line
  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 17px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  const metaLine = `${audit.meta.author}   ·   v${audit.meta.version}   ·   ${audit.meta.license}   ·   ~${audit.meta.estTokens} tokens`;
  ctx.fillText(metaLine, 80, 444);

  // Install command terminal bar
  const cmdSlug = (installSlug || `owner/repo/${audit.meta.name}`).trim();
  const installCmd = `hermes skills install ${cmdSlug}`;
  roundRect(ctx, 80, 476, W - 160, 74, 14);
  ctx.fillStyle = '#09090B';
  ctx.fill();
  ctx.strokeStyle = 'rgba(37, 99, 235, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#10B981';
  ctx.font = '600 22px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText('$', 108, 521);

  const maxCmdWidth = W - 256;
  let cmdSize = 20;
  ctx.font = `500 ${cmdSize}px "JetBrains Mono", ui-monospace, monospace`;
  while (cmdSize > 12 && ctx.measureText(installCmd).width > maxCmdWidth) {
    cmdSize -= 1;
    ctx.font = `500 ${cmdSize}px "JetBrains Mono", ui-monospace, monospace`;
  }
  let cmdText = installCmd;
  while (cmdText.length > 10 && ctx.measureText(cmdText).width > maxCmdWidth) {
    cmdText = cmdText.slice(0, -2) + '…';
  }
  ctx.fillStyle = '#F3F4F6';
  ctx.fillText(cmdText, 134, 520);

  // Watermark bottom right inside frame
  ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
  ctx.font = '500 14px Inter, -apple-system, BlinkMacSystemFont, sans-serif';
  ctx.fillText('Hermes Pulse Share Studio', W - 262, 574);
}
