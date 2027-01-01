import type { RunResult } from "./run.js";

function bar(label: string, value: number, max: number, color: string): string {
  const w = max <= 0 ? 0 : Math.max(0, Math.min(280, (value / max) * 280));
  return `<div class="row"><span>${label}</span><svg width="300" height="16" aria-hidden="true"><rect width="${w.toFixed(1)}" height="16" fill="${color}"></rect></svg><b>${value.toFixed(3)}</b></div>`;
}

export function renderReport(run: RunResult): string {
  const lengths = run.boards.flatMap((b) => b.parts.filter((p) => p.rejectCause !== "MISSING_BOARD" && p.rejectCause !== "NOT_SEPARATED").map((p) => p.lengthErrorIn));
  const finite = lengths.filter((n) => Number.isFinite(n));
  const min = finite.length ? Math.min(...finite) : 0;
  const max = finite.length ? Math.max(...finite) : 0;
  const bins = 11;
  const span = Math.max(max - min, 1e-9);
  const counts = Array.from({ length: bins }, () => 0);
  for (const value of finite) {
    const i = Math.min(bins - 1, Math.floor(((value - min) / span) * bins));
    counts[i] = (counts[i] ?? 0) + 1;
  }
  const peak = Math.max(1, ...counts);
  const bars = counts.map((c, i) => {
    const h = (c / peak) * 80;
    const x = 20 + i * 22;
    const edge = min + ((i + 0.5) * span) / bins;
    return `<g><rect x="${x}" y="${100 - h}" width="18" height="${h}" fill="#9a3412"></rect><text x="${x}" y="114" font-size="7" fill="#444">${edge.toFixed(3)}</text></g>`;
  }).join("");
  const causeMax = Math.max(1, ...Object.values(run.rejectCauses), 1);
  const causes = Object.entries(run.rejectCauses);
  const resourceMax = Math.max(1, ...run.resources.flatMap((r) => [r.busySec, r.idleSec, r.blockedSec, r.starvedSec]));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${run.jobId} — modeled, not measured</title>
<style>
  body { font: 15px/1.45 "Iowan Old Style", Palatino, serif; margin: 2rem; color: #1c1917; background: #faf7f2; }
  h1 { font-size: 1.6rem; margin-bottom: 0; }
  .banner { background: #7f1d1d; color: #fff; padding: 0.6rem 0.8rem; letter-spacing: 0.04em; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 0.8rem; margin: 1rem 0; }
  .card { background: #fff; border: 1px solid #e7e5e4; padding: 0.7rem; }
  .card b { display: block; font-size: 1.3rem; }
  .row { display: grid; grid-template-columns: 140px 300px 90px; gap: 0.4rem; align-items: center; margin: 0.2rem 0; }
  h2 { font-size: 1.1rem; margin-top: 1.4rem; }
  ul { max-width: 46rem; }
</style>
</head>
<body>
<p class="banner">MODELED, NOT MEASURED · physicalRelease false · not a machine release</p>
<h1>${run.jobId}</h1>
<p>Seed ${run.seed}. ${run.yieldMeaning}. Allocation ${run.allocationAuthority}. Restraint established: ${run.restraintEstablished}. Configuration ${run.configuration.id} (${run.configuration.authority}, adopted ${run.configuration.adopted}).</p>
<div class="grid">
  <div class="card">Nominal job seconds<b>${run.nominalJobSeconds.toFixed(6)}</b></div>
  <div class="card">Occupied seconds<b>${run.occupiedSeconds.toFixed(3)}</b></div>
  <div class="card">Simulated completion, not yield<b>${(run.yield * 100).toFixed(1)}%</b></div>
  <div class="card">Conforming / attempted<b>${run.conformingParts} / ${run.attemptedParts}</b></div>
  <div class="card">Parts per 8 h<b>${run.partsPerShift.toFixed(1)}</b></div>
  <div class="card">Geometric one-roller overlap<b>${run.geometricOneRollerOverlays}</b></div>
  <div class="card">Remnant in<b>${run.remnantIn.toFixed(3)}</b></div>
  <div class="card">Scrap in<b>${run.scrapIn.toFixed(3)}</b></div>
</div>
<h2>Length error, inches</h2>
<svg viewBox="0 0 280 120" width="280" height="120">${bars}</svg>
<p>Min ${min.toFixed(4)} in, max ${max.toFixed(4)} in, n=${finite.length}. Target ±${(1 / 32).toFixed(5)} in.</p>
<h2>Reject causes</h2>
${causes.length ? causes.map(([k, v]) => bar(k, v, causeMax, "#44403c")).join("") : "<p>None.</p>"}
<h2>Resources, seconds</h2>
${run.resources.map((r) => `<h3>${r.id}</h3>${bar("busy", r.busySec, resourceMax, "#1d4ed8")}${bar("idle", r.idleSec, resourceMax, "#a8a29e")}${bar("blocked", r.blockedSec, resourceMax, "#b45309")}${bar("starved", r.starvedSec, resourceMax, "#7f1d1d")}<p>${r.note}</p>`).join("")}
<h2>Conflicts</h2>
<ul>${run.conflicts.map((c) => `<li>${c}</li>`).join("")}</ul>
<h2>Unresolved</h2>
<ul>${run.unknowns.map((c) => `<li>${c}</li>`).join("")}</ul>
</body>
</html>`;
}
