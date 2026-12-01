import { MONTHS, aggregate, formatValue, weekly } from '../shared/data';
import type { Widget } from '../shared/doc';

type W = Pick<Widget, 'kind' | 'metric' | 'groupBy' | 'region'>;

/** Hand-drawn SVG charts: no chart library, so they match the rest of the UI exactly. */
export function WidgetChart({ w, wide = false }: { w: W; wide?: boolean }) {
  const data = aggregate(w.metric, w.groupBy, w.region);
  const max = Math.max(1, ...data.map((d) => d.value));

  if (w.kind === 'kpi') {
    const total = data.reduce((a, d) => a + d.value, 0);
    const series = weekly(w.metric, w.region);
    const last = data[data.length - 1]?.value ?? 0;
    const prev = data[data.length - 2]?.value ?? 0;
    const delta = prev ? ((last - prev) / prev) * 100 : 0;
    return (
      <div className="kpi">
        <div className="kpi-value">{formatValue(w.metric, total)}</div>
        <div className="kpi-sub">
          <span className="muted">Q3 total</span>
          {w.groupBy === 'month' && (
            <span className={`delta ${delta >= 0 ? 'up' : 'down'}`}>
              {delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(1)}% Sep vs Aug
            </span>
          )}
        </div>
        <Spark series={series} />
      </div>
    );
  }

  if (w.kind === 'table') {
    return (
      <table className="mini-table">
        <tbody>
          {data.map((d, i) => (
            <tr key={d.label}>
              <td className="rank">{String(i + 1).padStart(2, '0')}</td>
              <td>{d.label}</td>
              <td className="bar-cell">
                <span style={{ width: `${(d.value / max) * 100}%` }} />
              </td>
              <td className="num">{formatValue(w.metric, d.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  const Wd = wide ? 680 : 320;
  const H = 132;
  const top = 20;
  const bottom = 22;
  const left = 6;
  const right = 6;
  const plotH = H - top - bottom;
  const grid = [0, 0.5, 1].map((f) => top + plotH * f);

  if (w.kind === 'line') {
    const series = w.groupBy === 'month' ? weekly(w.metric, w.region) : data.map((d) => d.value);
    const labels = w.groupBy === 'month' ? null : data.map((d) => d.label);
    const lmax = Math.max(1, ...series);
    const lmin = Math.min(...series) * 0.85;
    const x = (i: number) => left + (i / Math.max(1, series.length - 1)) * (Wd - left - right);
    const ly = (v: number) => top + plotH - ((v - lmin) / (lmax - lmin || 1)) * plotH;
    const last = series.length - 1;
    const peak = series.indexOf(Math.max(...series));
    return (
      <svg className="chart" viewBox={`0 0 ${Wd} ${H}`} role="img" aria-label={`${w.metric} by week`}>
        {grid.map((g) => (
          <line key={g} x1={left} x2={Wd - right} y1={g} y2={g} className="gridline" />
        ))}
        <polyline className="line" points={series.map((v, i) => `${x(i)},${ly(v)}`).join(' ')} />
        {series.map((v, i) => (
          <circle key={i} className={i === last ? 'dot last' : 'dot'} cx={x(i)} cy={ly(v)} r={i === last ? 3.5 : 2.25} />
        ))}
        <text className="val strong" x={x(last) - 6} y={ly(series[last]) - 9} textAnchor="end">
          {formatValue(w.metric, series[last])}
        </text>
        {peak !== last && (
          <text className="val" x={x(peak)} y={ly(series[peak]) - 8} textAnchor="middle">
            peak {formatValue(w.metric, series[peak])}
          </text>
        )}
        {labels
          ? labels.map((l, i) => (
              <text key={l} className="lbl" x={x(i)} y={H - 5} textAnchor={i === 0 ? 'start' : i === labels.length - 1 ? 'end' : 'middle'}>
                {l}
              </text>
            ))
          : MONTHS.map((m, i) => (
              <g key={m}>
                <line className="tick" x1={x(i * 4.4)} x2={x(i * 4.4)} y1={top + plotH} y2={top + plotH + 5} />
                <text className="lbl" x={x(i * 4.4) + 3} y={H - 5}>
                  {m}
                </text>
              </g>
            ))}
        <line x1={left} x2={Wd - right} y1={top + plotH} y2={top + plotH} className="axis" />
      </svg>
    );
  }

  const step = (Wd - left - right) / data.length;
  const by = (v: number) => top + plotH - (v / max) * plotH;
  const best = data.reduce((b, d, i) => (d.value > data[b].value ? i : b), 0);
  const maxChars = Math.floor(step / 6.2);
  return (
    <svg className="chart" viewBox={`0 0 ${Wd} ${H}`} role="img" aria-label={`${w.metric} by ${w.groupBy}`}>
      {grid.map((g) => (
        <line key={g} x1={left} x2={Wd - right} y1={g} y2={g} className="gridline" />
      ))}
      {data.map((d, i) => {
        const bw = Math.min(56, step * 0.5);
        const bx = left + i * step + (step - bw) / 2;
        return (
          <g key={d.label}>
            <rect className={i === best ? 'bar best' : 'bar'} x={bx} y={by(d.value)} width={bw} height={top + plotH - by(d.value)} />
            <text className={i === best ? 'val strong' : 'val'} x={bx + bw / 2} y={by(d.value) - 6} textAnchor="middle">
              {formatValue(w.metric, d.value)}
            </text>
            <text className="lbl" x={bx + bw / 2} y={H - 5} textAnchor="middle">
              {d.label.length > maxChars ? d.label.slice(0, maxChars - 1) + '…' : d.label}
            </text>
          </g>
        );
      })}
      <line x1={left} x2={Wd - right} y1={top + plotH} y2={top + plotH} className="axis" />
    </svg>
  );
}

function Spark({ series }: { series: number[] }) {
  const W = 300;
  const H = 34;
  const mx = Math.max(1, ...series);
  const mn = Math.min(...series);
  const x = (i: number) => (i / Math.max(1, series.length - 1)) * (W - 4) + 2;
  const y = (v: number) => H - 3 - ((v - mn) / (mx - mn || 1)) * (H - 6);
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      {series.map((v, i) => (
        <rect key={i} className={i === series.length - 1 ? 'sbar last' : 'sbar'} x={x(i) - 7} y={y(v)} width={14} height={H - y(v)} />
      ))}
    </svg>
  );
}
