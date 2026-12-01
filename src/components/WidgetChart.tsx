import { aggregate, formatValue } from '../shared/data';
import type { Widget } from '../shared/doc';

/** Small hand-drawn SVG charts: no chart library needed. */
export function WidgetChart({ w, wide = false }: { w: Pick<Widget, 'kind' | 'metric' | 'groupBy' | 'region'>; wide?: boolean }) {
  const data = aggregate(w.metric, w.groupBy, w.region);
  const max = Math.max(1, ...data.map((d) => d.value));

  if (w.kind === 'kpi') {
    const total = data.reduce((a, d) => a + d.value, 0);
    const last = data[data.length - 1]?.value ?? 0;
    const prev = data[data.length - 2]?.value ?? 0;
    const delta = prev ? ((last - prev) / prev) * 100 : 0;
    return (
      <div className="kpi">
        <div className="kpi-value mono">{formatValue(w.metric, total)}</div>
        {w.groupBy === 'month' && (
          <div className="kpi-sub mono">
            Sep vs Aug <span className={delta >= 0 ? 'up' : 'down'}>{delta >= 0 ? '+' : ''}{delta.toFixed(1)}%</span>
          </div>
        )}
      </div>
    );
  }

  if (w.kind === 'table') {
    return (
      <table className="mini-table mono">
        <tbody>
          {data.map((d) => (
            <tr key={d.label}>
              <td>{d.label}</td>
              <td className="num">{formatValue(w.metric, d.value)}</td>
              <td className="bar-cell">
                <span style={{ width: `${(d.value / max) * 100}%` }} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  const W = wide ? 680 : 320;
  const H = 120;
  const pad = 30;
  const step = (W - pad * 2) / Math.max(1, data.length - (w.kind === 'line' ? 1 : 0));
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H + 14}`} role="img" aria-label={`${w.metric} by ${w.groupBy}`}>
      <line x1={pad} x2={W - pad} y1={H - pad} y2={H - pad} className="axis" />
      {w.kind === 'line' ? (
        <>
          <polyline className="line" points={data.map((d, i) => `${pad + i * step},${y(d.value)}`).join(' ')} />
          {data.map((d, i) => (
            <g key={d.label}>
              <circle className="dot" cx={pad + i * step} cy={y(d.value)} r={3} />
              <text className="val" x={pad + i * step} y={y(d.value) - 8} textAnchor="middle">
                {formatValue(w.metric, d.value)}
              </text>
              <text className="lbl" x={pad + i * step} y={H + 6} textAnchor="middle">
                {d.label}
              </text>
            </g>
          ))}
        </>
      ) : (
        data.map((d, i) => {
          const bw = step * 0.56;
          const x = pad + i * step + (step - bw) / 2;
          return (
            <g key={d.label}>
              <rect className="bar" x={x} y={y(d.value)} width={bw} height={H - pad - y(d.value)} rx={2} />
              <text className="val" x={x + bw / 2} y={y(d.value) - 5} textAnchor="middle">
                {formatValue(w.metric, d.value)}
              </text>
              <text className="lbl" x={x + bw / 2} y={H + 6} textAnchor="middle">
                {d.label.length > Math.floor(step / 6.5) ? d.label.slice(0, Math.floor(step / 6.5) - 1) + '…' : d.label}
              </text>
            </g>
          );
        })
      )}
    </svg>
  );
}
